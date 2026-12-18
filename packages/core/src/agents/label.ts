/**
 * label: gives every transaction a category, with where it came from (hard rule 6).
 *
 * Order (docs/06): your own rules and the system rules run on the server over the minimal
 * fields (/process/classify), then the model that learned from your confirmed labels runs here,
 * on the device. A transaction that nothing labels with confidence 0.80 or more goes to the
 * review queue. A label you set by hand is final. With the LLM off (the default) nothing else
 * is needed (AC7.4).
 */
import type { SqlDb, SqlValue } from "../db/types";
import type { SyncEngine } from "../sync/engine";
import { amountBucket, features, predictText, type Weights } from "../ml/index";
import { SYSTEM_CATEGORIES } from "./categories";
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
    counterparty_hmac: cp.normalized ? env.hash(cp.normalized) : "",
    own_payment_id_kind: ownKind(env.db, cp.normalized),
    day_of_month: Number.isNaN(at.getTime()) ? 1 : at.getUTCDate(),
    recurring_kind: typeof t["counterparty_id"] === "string" ? recurringKindOf(env.db, t["counterparty_id"]) : null,
  };
}

export interface LabelReport {
  labelled: number;
  byRule: number;
  byModel: number;
  review: number;
}

/** Label every transaction that has no category yet. Safe to run again. */
export async function labelPending(env: LabelEnv): Promise<LabelReport> {
  const report: LabelReport = { labelled: 0, byRule: 0, byModel: 0, review: 0 };
  const pending = env.db.all<Row>(
    "SELECT * FROM transactions WHERE deleted = 0 AND category_id IS NULL AND status IN ('auto','needs_review') ORDER BY occurred_at, id",
  );
  const rules = userRules(env.db);
  const model = latestModel(env.db);
  for (let start = 0; start < pending.length; start += BATCH) {
    const chunk = pending.slice(start, start + BATCH);
    const results = await env.api.classify(chunk.map((t) => item(env, t)), rules);
    const byRef = new Map(results.map((r) => [r.ref, r.label]));
    for (const t of chunk) {
      const id = String(t["id"]);
      const label = byRef.get(id) ?? null;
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
  const codes = t["codes"] ? (JSON.parse(String(t["codes"])) as string[]) : [];
  return predictText(w, features(cp.normalized, codes, String(t["mode"] ?? "other"), String(t["direction"]), amountBucket(Number(t["amount_paise"]))));
}

async function setLabel(
  env: Pick<LabelEnv, "engine">,
  id: string,
  categoryKey: string,
  ruleId: string,
  confidence: number,
  source: string,
  status: string,
): Promise<void> {
  await env.engine.upsert("transactions", {
    id,
    category_id: categoryId(categoryKey),
    flow_type: flowOf(categoryKey),
    confidence,
    rule_id: ruleId,
    label_source: source,
    status,
  });
}

/** Transactions waiting for you, newest first. */
export function reviewQueue(db: SqlDb): Row[] {
  return db.all<Row>("SELECT * FROM transactions WHERE deleted = 0 AND status = 'needs_review' ORDER BY occurred_at DESC, id");
}

export interface Correction {
  /** Make a rule from the payee and apply it to the past and the future (AC7.2). */
  remember?: boolean;
}

/** Your label is final: it is never changed by a rule or the model (rule_id user.manual). */
export async function correctLabel(env: LabelEnv, transactionId: string, categoryKey: string, opts: Correction = {}): Promise<{ relabelled: number }> {
  await setLabel(env, transactionId, categoryKey, MANUAL, 1, "user", "confirmed");
  if (!opts.remember) return { relabelled: 0 };
  const t = env.engine.get("transactions", transactionId);
  const cp = counterpartyName(env.db, t?.["counterparty_id"] ?? null);
  if (!cp.normalized) return { relabelled: 0 };
  const hash = env.hash(cp.normalized);
  const ruleId = await upsertUserRule(env, hash, categoryKey);
  return { relabelled: await reapplyRule(env, ruleId, hash, categoryKey) };
}

async function upsertUserRule(env: LabelEnv, hash: string, categoryKey: string): Promise<string> {
  const conditions = JSON.stringify({ all: [{ op: "eq", field: "counterparty_hmac", value: hash }] });
  const existing = env.db
    .all<{ id: string }>("SELECT id FROM rules WHERE deleted = 0 AND layer = 'user' AND created_by = 'user' AND conditions = ?", [conditions])[0];
  return env.engine.upsert("rules", {
    ...(existing ? { id: existing.id } : {}),
    priority: 100,
    layer: "user",
    conditions,
    action: JSON.stringify({ flow_type: flowOf(categoryKey), category_key: categoryKey }),
    created_by: "user",
    active: 1,
  });
}

/** Past transactions of the same payee get the rule label. Labels you set by hand stay. */
async function reapplyRule(env: LabelEnv, ruleId: string, hash: string, categoryKey: string): Promise<number> {
  let n = 0;
  const rows = env.db.all<Row>("SELECT t.* FROM transactions t WHERE t.deleted = 0 AND t.counterparty_id IS NOT NULL AND (t.rule_id IS NULL OR t.rule_id != ?)", [MANUAL]);
  for (const t of rows) {
    const cp = counterpartyName(env.db, t["counterparty_id"] ?? null);
    if (!cp.normalized || env.hash(cp.normalized) !== hash) continue;
    if (t["category_id"] === categoryId(categoryKey) && t["rule_id"] === `user.${ruleId}`) continue;
    await setLabel(env, String(t["id"]), categoryKey, `user.${ruleId}`, 1, "user", "auto");
    n += 1;
  }
  return n;
}

/** Money spent, never counting moves between your own accounts, card bills or refunds. */
export function spendingTotal(db: SqlDb, fromIso: string, toIso: string): number {
  const row = db.all<{ n: number | null }>(
    "SELECT sum(amount_paise) AS n FROM transactions WHERE deleted = 0 AND direction = 'debit' AND flow_type = 'spending' AND status != 'excluded' AND datetime(occurred_at) >= datetime(?) AND datetime(occurred_at) < datetime(?)",
    [fromIso, toIso],
  )[0];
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
    if (!cp.normalized) continue;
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
