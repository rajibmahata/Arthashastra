/**
 * label: gives every transaction a category, with where it came from (hard rule 6).
 *
 * Order (docs/06, CR-050), the first label with confidence 0.80 or more wins:
 * 1. your own rules and your own accounts (from /process/classify, over the minimal fields);
 * 2. what you taught it on this phone (ml/memory.ts): an exact note, then the nearest payments you labelled;
 * 3. the system rules and the merchant list (from /process/classify);
 * 4. the linear model that learned from your confirmed labels, run here on the device.
 * Anything else goes to the review queue. A label you set by hand is final. Notes never leave the
 * phone. With the LLM off (the default) nothing else is needed (AC7.4).
 */
import type { SqlDb, SqlValue } from "../db/types";
import type { SyncEngine } from "../sync/engine";
import { amountBucket, features, predictText, type Weights } from "../ml/index";
import { LabelMemory, type MemoryGuess } from "../ml/memory";
import { CARD_BILL_SPENT, IN_RANGE, MONEY_OUT } from "../views/flow";
import { isNamelessAutopay, payeeKey } from "./autopay-key";
import { cardBillCategory, countBillsOnce, hasPurchases } from "./card-bills";
import { SYSTEM_CATEGORIES } from "./categories";
import { clearOtherSide, linkMove, NOT_OWN, unpairOwnMove } from "./own-moves";
import { recurringKindOf } from "./recurring";
import type { ClassifyItem, ProcessApi, TrainExample, UserRuleSnapshot } from "./process-api";

export const AUTO_THRESHOLD = 0.8;
export const MIN_LABELS = 20;
const BATCH = 500;
const MANUAL = "user.manual";

export interface LabelEnv {
  db: SqlDb;
  engine: SyncEngine;
  api: ProcessApi;
  /** Keyed hash of a normalised name (crypto.searchHasher): rules match on it. */
  hash: (text: string) => string;
  now?: () => number;
}

type Row = Record<string, SqlValue>;

export const categoryId = (key: string): string => `cat:${key}`;
export const flowOf = (key: string): string => key.split(".")[0]!;

/** The system categories, with the same ids on every device. Run once per start. */
export async function ensureCategories(env: Pick<LabelEnv, "db" | "engine">): Promise<number> {
  let added = 0;
  for (const [key, parent, level, name, flow] of SYSTEM_CATEGORIES) {
    if (env.engine.get("categories", categoryId(key))) continue;
    await env.engine.upsert("categories", {
      id: categoryId(key),
      key,
      parent_id: parent ? categoryId(parent) : null,
      level,
      name,
      flow_type: flow,
      is_system: 1,
    });
    added += 1;
  }
  return added;
}

export const OTHER_INVESTMENT = "investment.other_investment";
export const MAX_CATEGORY_NAME = 40;

/** A name you typed after choosing Other investment, kept as your own investment category so it can be picked
 * again and shows in the Investments list. The same name (any case or spacing) gives back the same category, a
 * system name (PPF, Gold...) gives back that system category. Null when the name is empty. */
export async function ensureInvestmentCategory(env: Pick<LabelEnv, "db" | "engine">, typed: string): Promise<string | null> {
  const name = typed.replace(/\s+/g, " ").trim().slice(0, MAX_CATEGORY_NAME).trim();
  if (!name) return null;
  const same = env.db.all<{ key: string }>(
    "SELECT key FROM categories WHERE deleted = 0 AND level = 2 AND parent_id = ? AND lower(name) = lower(?) ORDER BY is_system DESC, id LIMIT 1",
    [categoryId("investment"), name],
  )[0];
  if (same?.key) return same.key;
  const key = `investment.own_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  await env.engine.upsert("categories", { id: categoryId(key), key, parent_id: categoryId("investment"), level: 2, name, flow_type: "investment", is_system: 0 });
  return key;
}

function counterpartyName(db: SqlDb, id: SqlValue): { name: string | null; normalized: string } {
  if (typeof id !== "string") return { name: null, normalized: "" };
  const row = db.all<{ name: string; normalized: string }>("SELECT name, normalized FROM counterparties WHERE id = ?", [id])[0];
  return row ? { name: row.name, normalized: row.normalized } : { name: null, normalized: "" };
}

/** The payee is one of your own cards, wallets or UPI IDs (registered under an account). */
function ownKind(db: SqlDb, normalized: string): "card" | "wallet" | "upi" | null {
  if (!normalized) return null;
  for (const p of db.all<{ kind: string; value: string }>("SELECT kind, value FROM payment_ids WHERE deleted = 0")) {
    const v = p.value.toUpperCase();
    if (v.length >= 4 && (p.kind === "upi" ? normalized === v : normalized.includes(v))) {
      if (p.kind === "card" || p.kind === "wallet" || p.kind === "upi") return p.kind;
    }
  }
  return null;
}

function userRules(db: SqlDb): UserRuleSnapshot[] {
  return db
    .all<{ id: string; priority: number; conditions: string; action: string }>(
      "SELECT id, priority, conditions, action FROM rules WHERE deleted = 0 AND active = 1 AND layer = 'user' AND created_by = 'user'",
    )
    .map((r) => {
      const action = JSON.parse(r.action) as { flow_type: string; category_key: string };
      return { id: r.id, priority: r.priority, flow_type: action.flow_type, category_key: action.category_key, conditions: JSON.parse(r.conditions) };
    });
}

function latestModel(db: SqlDb): { version: string; weights: Weights } | null {
  const row = db.all<{ version: string; weights: string }>("SELECT version, weights FROM ml_models WHERE deleted = 0 ORDER BY trained_at DESC, id DESC LIMIT 1")[0];
  return row ? { version: row.version, weights: JSON.parse(row.weights) as Weights } : null;
}

function item(env: LabelEnv, t: Row): ClassifyItem {
  const cp = counterpartyName(env.db, t["counterparty_id"] ?? null);
  const at = new Date(String(t["occurred_at"]));
  return {
    ref: String(t["id"]),
    counterparty: cp.name,
    direction: t["direction"] === "credit" ? "credit" : "debit",
    amount_paise: Number(t["amount_paise"]),
    mode: String(t["mode"] ?? "other"),
    codes: t["codes"] ? (JSON.parse(String(t["codes"])) as string[]) : [],
    counterparty_hmac: cp.normalized ? env.hash(payeeKey(cp.normalized, t["account_id"], t["amount_paise"])) : "",
    own_payment_id_kind: ownKind(env.db, cp.normalized),
    day_of_month: Number.isNaN(at.getTime()) ? 1 : at.getUTCDate(),
    recurring_kind: typeof t["counterparty_id"] === "string" && !isNamelessAutopay(cp.normalized) ? recurringKindOf(env.db, t["counterparty_id"]) : null,
  };
}

export interface LabelReport {
  labelled: number;
  byRule: number;
  /** Labelled from your own notes and corrections (ml/memory.ts). */
  byMemory: number;
  byModel: number;
  review: number;
}

/** Your own rules and your own accounts beat what the phone learned; system rules do not. */
const isYours = (source: string): boolean => source === "user" || source === "ownership";

function memoryInput(env: Pick<LabelEnv, "db">, t: Row): Parameters<LabelMemory["guess"]>[0] {
  const cp = counterpartyName(env.db, t["counterparty_id"] ?? null);
  return {
    payee: cp.normalized,
    note: typeof t["notes"] === "string" ? t["notes"] : "",
    mode: String(t["mode"] ?? "other"),
    direction: t["direction"] === "credit" ? "credit" : "debit",
    codes: t["codes"] ? (JSON.parse(String(t["codes"])) as string[]) : [],
    autopay: isNamelessAutopay(cp.normalized) ? payeeKey(cp.normalized, t["account_id"], t["amount_paise"]) : null,
  };
}

const memoryRule = (g: MemoryGuess): string => (g.how === "note" ? "memory.note" : "memory.nearest");

async function setFromMemory(env: Pick<LabelEnv, "engine">, id: string, g: MemoryGuess): Promise<void> {
  await setLabel(env, id, g.category, memoryRule(g), g.confidence, "ml", "auto");
}

/** Label every transaction that has no category yet. Safe to run again. */
export async function labelPending(env: LabelEnv): Promise<LabelReport> {
  const report: LabelReport = { labelled: 0, byRule: 0, byMemory: 0, byModel: 0, review: 0 };
  const pending = env.db.all<Row>(
    "SELECT * FROM transactions WHERE deleted = 0 AND category_id IS NULL AND status IN ('auto','needs_review') ORDER BY occurred_at, id",
  );
  const rules = userRules(env.db);
  const model = latestModel(env.db);
  const memory = LabelMemory.fromDb(env.db);
  for (let start = 0; start < pending.length; start += BATCH) {
    const chunk = pending.slice(start, start + BATCH);
    const results = await env.api.classify(chunk.map((t) => item(env, t)), rules);
    const byRef = new Map(results.map((r) => [r.ref, r.label]));
    for (const t of chunk) {
      const id = String(t["id"]);
      const label = byRef.get(id) ?? null;
      const sure = label && label.confidence >= AUTO_THRESHOLD ? label : null;
      if (sure && isYours(sure.label_source)) {
        await setLabel(env, id, sure.category_key, sure.rule_id, sure.confidence, sure.label_source, "auto");
        report.labelled += 1;
        report.byRule += 1;
        continue;
      }
      const learned = memory.size > 0 ? memory.guess(memoryInput(env, t)) : null;
      if (learned && learned.confidence >= AUTO_THRESHOLD) {
        await setFromMemory(env, id, learned);
        report.labelled += 1;
        report.byMemory += 1;
        continue;
      }
      if (label && label.confidence >= AUTO_THRESHOLD) {
        await setLabel(env, id, label.category_key, label.rule_id, label.confidence, label.label_source, "auto");
        report.labelled += 1;
        report.byRule += 1;
        continue;
      }
      const guess = model ? guessWithModel(env, model.weights, t) : null;
      if (guess && model && guess.probability >= AUTO_THRESHOLD) {
        await setLabel(env, id, guess.category, `ml.${model.version}`, guess.probability, "ml", "auto");
        report.labelled += 1;
        report.byModel += 1;
        continue;
      }
      if (t["status"] !== "needs_review") await env.engine.upsert("transactions", { id, status: "needs_review" });
      report.review += 1;
    }
  }
  return report;
}

function guessWithModel(env: LabelEnv, w: Weights, t: Row): { category: string; probability: number } | null {
  const cp = counterpartyName(env.db, t["counterparty_id"] ?? null);
  if (isNamelessAutopay(cp.normalized)) return null; // the words say nothing about what it is
  const codes = t["codes"] ? (JSON.parse(String(t["codes"])) as string[]) : [];
  return predictText(w, features(cp.normalized, codes, String(t["mode"] ?? "other"), String(t["direction"]), amountBucket(Number(t["amount_paise"]))));
}

export async function setLabel(
  env: Pick<LabelEnv, "engine">,
  id: string,
  categoryKey: string,
  ruleId: string,
  confidence: number,
  source: string,
  status: string,
): Promise<void> {
  // A new label never brings a marked duplicate, or what is not a payment, back into the totals.
  const now = env.engine.get("transactions", id);
  const out = typeof now?.["duplicate_of"] === "string" || now?.["status"] === "excluded";
  await env.engine.upsert("transactions", {
    id,
    category_id: categoryId(categoryKey),
    flow_type: flowOf(categoryKey),
    confidence,
    rule_id: ruleId,
    label_source: source,
    status: out ? "excluded" : status,
  });
}

/** Transactions waiting for you, newest first. */
export function reviewQueue(db: SqlDb): Row[] {
  return db.all<Row>("SELECT * FROM transactions WHERE deleted = 0 AND status = 'needs_review' ORDER BY occurred_at DESC, id");
}

export interface Correction {
  /** Make a rule from the payee and apply it to the past and the future (AC7.2). For an automatic debit without a name
   * the rule is for its account and amount (autopay-key.ts). */
  remember?: boolean;
}

export interface CorrectionResult {
  /** Earlier payments to the same payee relabelled by the remembered rule. */
  relabelled: number;
  /** Payments waiting for a label that the phone could now label from what you taught it. */
  learned: number;
}

/** One category for you, two for the app: counted as spending, or not when the purchases on the card count (CR-081). */
export const isCardBill = (key: string | null): boolean => key !== null && (categoryId(key) === CARD_BILL_SPENT || key === "own_move.credit_card_bill");
/** A move takes its other side with it. A card bill only when its purchases are in the app: otherwise
 * the payment from the bank would stop being spending and nothing would count. */
export const joinsOtherSide = (db: SqlDb, key: string, id: string): boolean => flowOf(key) === "own_move" && (!isCardBill(key) || hasPurchases(db, id));

/** Your label is final: it is never changed by a rule or the model (rule_id user.manual). It is also a
 * lesson: the payment moves to the list of its new category at once (its flow_type follows the category),
 * and the on-phone memory learns from it straight away. */
export async function correctLabel(env: LabelEnv, transactionId: string, categoryKey: string, opts: Correction = {}): Promise<CorrectionResult> {
  if (isCardBill(categoryKey)) categoryKey = cardBillCategory(env.db, transactionId);
  await releaseMove(env, transactionId, categoryKey);
  await setLabel(env, transactionId, categoryKey, MANUAL, 1, "user", "confirmed");
  if (joinsOtherSide(env.db, categoryKey, transactionId)) await linkClear(env, transactionId);
  if (isCardBill(categoryKey)) await countBillsOnce(env);
  let relabelled = 0;
  if (opts.remember) {
    const t = env.engine.get("transactions", transactionId);
    const cp = counterpartyName(env.db, t?.["counterparty_id"] ?? null);
    if (cp.normalized) {
      const hash = env.hash(payeeKey(cp.normalized, t?.["account_id"], t?.["amount_paise"]));
      const direction = String(t?.["direction"]);
      const ruleId = await upsertUserRule(env, hash, categoryKey, direction);
      relabelled = await reapplyRule(env, ruleId, hash, categoryKey, direction);
    }
  }
  return { relabelled, learned: await learnFromYou(env) };
}

/** A move has two sides. When this one becomes something else, the other is an ordinary payment again. */
async function releaseMove(env: Pick<LabelEnv, "db" | "engine">, id: string, categoryKey: string): Promise<void> {
  const other = env.engine.get("transactions", id)?.["paired_with"];
  if (typeof other === "string" && other !== NOT_OWN && flowOf(categoryKey) !== "own_move" && !isCardBill(categoryKey)) await unpairOwnMove(env, id);
}

/** You said this is a move between your accounts: when it is clear what the other side is, both change together. */
async function linkClear(env: Pick<LabelEnv, "db" | "engine">, id: string): Promise<void> {
  if (typeof env.engine.get("transactions", id)?.["paired_with"] === "string") return;
  const other = clearOtherSide(env.db, id);
  if (other) await linkMove(env, id, other);
}

/** Label what waits in the review queue from your notes and corrections. On the phone only, no server call. */
export async function learnFromYou(env: Pick<LabelEnv, "db" | "engine">): Promise<number> {
  const memory = LabelMemory.fromDb(env.db);
  if (memory.size === 0) return 0;
  let n = 0;
  for (const t of reviewQueue(env.db)) {
    const g = memory.guess(memoryInput(env, t));
    if (!g || g.confidence < AUTO_THRESHOLD) continue;
    await setFromMemory(env, String(t["id"]), g);
    n += 1;
  }
  return n;
}

export interface NoteResult {
  /** The category the note led to, when the payment was not labelled by you and the note was enough to label it. */
  category: string | null;
  /** Other payments waiting for a label that the phone labelled thanks to this note. */
  learned: number;
}

/** Save a note on a payment. Notes stay on the phone and teach the memory: on a payment you labelled, the note
 * is remembered with your category; on any other payment, a note you used before labels it the same way. */
export async function saveNote(env: Pick<LabelEnv, "db" | "engine">, transactionId: string, note: string): Promise<NoteResult> {
  const text = note.trim();
  await env.engine.upsert("transactions", { id: transactionId, notes: text || null });
  const t = env.engine.get("transactions", transactionId);
  let category: string | null = null;
  if (t && text && t["rule_id"] !== MANUAL) {
    const g = LabelMemory.fromDb(env.db).guess(memoryInput(env, t));
    if (g && g.confidence >= AUTO_THRESHOLD && t["category_id"] !== categoryId(g.category)) {
      await setFromMemory(env, transactionId, g);
      category = g.category;
    }
  }
  return { category, learned: t?.["rule_id"] === MANUAL ? await learnFromYou(env) : 0 };
}

/** What the phone would suggest for a payment from your notes and corrections, or null. Shown before you pick. */
export function suggestFromMemory(db: SqlDb, transactionId: string): MemoryGuess | null {
  const t = db.all<Row>("SELECT * FROM transactions WHERE id = ?", [transactionId])[0];
  if (!t) return null;
  return LabelMemory.fromDb(db).guess(memoryInput({ db }, t));
}

/** A card bill is remembered for one direction only: an app that pays your bills can also send you money. */
async function upsertUserRule(env: LabelEnv, hash: string, categoryKey: string, direction: string): Promise<string> {
  const payee = { op: "eq", field: "counterparty_hmac", value: hash };
  const oneWay = JSON.stringify({ all: [payee, { op: "direction", value: direction }] });
  const bill = isCardBill(categoryKey);
  const conditions = bill ? oneWay : JSON.stringify({ all: [payee] });
  // The narrow rule goes first, so it must not outlive a newer choice for the same payee.
  if (!bill) for (const r of env.db.all<{ id: string }>("SELECT id FROM rules WHERE deleted = 0 AND layer = 'user' AND created_by = 'user' AND conditions = ?", [oneWay])) await env.engine.remove("rules", r.id);
  const existing = env.db
    .all<{ id: string }>("SELECT id FROM rules WHERE deleted = 0 AND layer = 'user' AND created_by = 'user' AND conditions = ?", [conditions])[0];
  return env.engine.upsert("rules", {
    ...(existing ? { id: existing.id } : {}),
    priority: bill ? 90 : 100,
    layer: "user",
    conditions,
    action: JSON.stringify({ flow_type: flowOf(categoryKey), category_key: categoryKey }),
    created_by: "user",
    active: 1,
  });
}

/** Past transactions of the same payee get the rule label. Labels you set by hand stay. */
async function reapplyRule(env: LabelEnv, ruleId: string, hash: string, categoryKey: string, direction: string): Promise<number> {
  let n = 0;
  const rows = env.db.all<Row>("SELECT t.* FROM transactions t WHERE t.deleted = 0 AND t.counterparty_id IS NOT NULL AND (t.rule_id IS NULL OR t.rule_id != ?)", [MANUAL]);
  for (const t of rows) {
    const cp = counterpartyName(env.db, t["counterparty_id"] ?? null);
    if (!cp.normalized || env.hash(payeeKey(cp.normalized, t["account_id"], t["amount_paise"])) !== hash) continue;
    if (isCardBill(categoryKey) && t["direction"] !== direction) continue;
    if (t["category_id"] === categoryId(categoryKey) && t["rule_id"] === `user.${ruleId}`) continue;
    await releaseMove(env, String(t["id"]), categoryKey);
    await setLabel(env, String(t["id"]), categoryKey, `user.${ruleId}`, 1, "user", "auto");
    n += 1;
  }
  return n;
}

/** Money spent: every debit to the outside (views/flow.ts MONEY_OUT), including EMIs and investments, never moves
 * between your own accounts, card bills or refunds. */
export function spendingTotal(db: SqlDb, fromIso: string, toIso: string): number {
  const row = db.all<{ n: number | null }>(`SELECT sum(t.amount_paise) AS n FROM transactions t WHERE ${MONEY_OUT} AND ${IN_RANGE}`, [fromIso, toIso])[0];
  return row?.n ?? 0;
}

export interface RetrainResult {
  trained: boolean;
  reason?: string;
}

/** Weekly: when you confirmed at least MIN_LABELS new labels, fit a new model on the server and
 * keep it only if it is not clearly worse than the one you have. */
export async function retrainIfDue(env: LabelEnv, minNew = MIN_LABELS): Promise<RetrainResult> {
  const rows = env.db.all<Row>("SELECT * FROM transactions WHERE deleted = 0 AND label_source = 'user' AND category_id IS NOT NULL");
  const previous = latestModel(env.db);
  if (rows.length - (previous?.weights.labels ?? 0) < minNew) return { trained: false, reason: "not-enough-new-labels" };
  const examples: TrainExample[] = [];
  for (const t of rows) {
    const cp = counterpartyName(env.db, t["counterparty_id"] ?? null);
    if (!cp.normalized || isNamelessAutopay(cp.normalized)) continue;
    examples.push({
      text: cp.normalized,
      mode: String(t["mode"] ?? "other"),
      direction: t["direction"] === "credit" ? "credit" : "debit",
      amount_bucket: amountBucket(Number(t["amount_paise"])),
      codes: t["codes"] ? (JSON.parse(String(t["codes"])) as string[]) : [],
      label: String(t["category_id"]).replace(/^cat:/, ""),
    });
  }
  const out = await env.api.train(examples);
  if (!out.trained || !out.weights || out.eval_accuracy === null) return { trained: false, reason: out.reason ?? "not-trained" };
  if (previous && out.eval_accuracy < previous.weights.eval_accuracy - 0.02) return { trained: false, reason: "worse-than-current" };
  const at = new Date((env.now ?? Date.now)()).toISOString();
  await env.engine.upsert("ml_models", { version: at, weights: JSON.stringify(out.weights), trained_at: at, eval_accuracy: out.eval_accuracy });
  return { trained: true };
}
