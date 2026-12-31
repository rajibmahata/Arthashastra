/**
 * Your rules and categories, for the rules screen (S9): list, preview before saving, switch off, delete.
 * A rule is made when you fix a label and choose to remember it (label.ts); here you look after them.
 */
import type { SqlDb, SqlValue } from "../db/types";
import { isNamelessAutopay, NAMELESS_AUTOPAY, payeeKey } from "./autopay-key";
import { cardBillCategory } from "./card-bills";
import { categoryId, flowOf, isCardBill, type LabelEnv } from "./label";

type Row = Record<string, SqlValue>;
const MANUAL = "user.manual";

export interface RuleItem {
  id: string;
  payee: string | null;
  categoryKey: string;
  categoryName: string;
  active: boolean;
  /** Payments this rule has labelled. */
  labelled: number;
}

const rupees = (paise: number): string => `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: paise % 100 ? 2 : 0 })}`;
const catName = (db: SqlDb, key: string): string => db.all<{ name: string }>("SELECT name FROM categories WHERE id = ?", [categoryId(key)])[0]?.name ?? key;

/** Your own rules, with the payee found again from its hash. */
export function userRuleList(env: Pick<LabelEnv, "db" | "hash">): RuleItem[] {
  const names = new Map<string, string>();
  for (const c of env.db.all<{ name: string; normalized: string }>("SELECT name, normalized FROM counterparties WHERE normalized != ''")) names.set(env.hash(c.normalized), c.name);
  for (const t of env.db.all<Row>("SELECT DISTINCT t.account_id, t.amount_paise, c.normalized FROM transactions t JOIN counterparties c ON c.id = t.counterparty_id WHERE t.deleted = 0 AND c.normalized = ?", [NAMELESS_AUTOPAY])) {
    names.set(env.hash(payeeKey(NAMELESS_AUTOPAY, t["account_id"], t["amount_paise"])), `Automatic debit of ${rupees(Number(t["amount_paise"]))}`);
  }
  // A rule for every debit without a name, made before CR-087, no longer matches anything.
  const retired = env.hash(NAMELESS_AUTOPAY);
  return env.db
    .all<Row>("SELECT id, conditions, action, active FROM rules WHERE deleted = 0 AND layer = 'user' AND created_by = 'user' ORDER BY id")
    .filter((r) => !String(r["conditions"]).includes(retired))
    .map((r) => {
      const cond = JSON.parse(String(r["conditions"])) as { all?: { field?: string; value?: string }[] };
      const hash = cond.all?.find((c) => c.field === "counterparty_hmac")?.value ?? "";
      const key = (JSON.parse(String(r["action"])) as { category_key: string }).category_key;
      const id = String(r["id"]);
      const n = env.db.all<{ n: number }>("SELECT count(*) AS n FROM transactions WHERE deleted = 0 AND rule_id = ?", [`user.${id}`])[0]?.n ?? 0;
      return { id, payee: names.get(hash) ?? null, categoryKey: key, categoryName: catName(env.db, key), active: r["active"] === 1, labelled: n };
    });
}

export interface RulePreview {
  payee: string | null;
  /** The bank names no one: the rule is for this account and amount, not for the payee. */
  autopay: boolean;
  /** Payments to this payee that would take the new category (labels you set by hand stay). */
  willChange: number;
  /** Payments to this payee you labelled by hand, which stay as they are. */
  stay: number;
}

/** What "remember for this payee" would do, before it is saved. */
export function previewRemember(env: Pick<LabelEnv, "db" | "hash">, transactionId: string, categoryKey: string): RulePreview {
  const t = env.db.all<Row>("SELECT counterparty_id, direction, account_id, amount_paise FROM transactions WHERE id = ?", [transactionId])[0];
  const cp = typeof t?.["counterparty_id"] === "string" ? env.db.all<{ name: string; normalized: string }>("SELECT name, normalized FROM counterparties WHERE id = ?", [t["counterparty_id"]])[0] : undefined;
  if (!cp || !cp.normalized) return { payee: cp?.name ?? null, autopay: false, willChange: 0, stay: 0 };
  const hash = env.hash(payeeKey(cp.normalized, t?.["account_id"], t?.["amount_paise"]));
  const bill = isCardBill(categoryKey);
  if (bill) categoryKey = cardBillCategory(env.db, transactionId);
  let willChange = 0;
  let stay = 0;
  for (const r of env.db.all<Row>("SELECT t.id, t.direction, t.category_id, t.rule_id, t.account_id, t.amount_paise, c.normalized FROM transactions t JOIN counterparties c ON c.id = t.counterparty_id WHERE t.deleted = 0")) {
    if (!r["normalized"] || env.hash(payeeKey(String(r["normalized"]), r["account_id"], r["amount_paise"])) !== hash || r["id"] === transactionId) continue;
    if (bill && r["direction"] !== t?.["direction"]) continue; // a bill is remembered for one direction
    if (r["rule_id"] === MANUAL) stay += 1;
    else if (r["category_id"] !== categoryId(categoryKey)) willChange += 1;
  }
  return { payee: cp.name, autopay: isNamelessAutopay(cp.normalized), willChange, stay };
}

export async function setRuleActive(env: Pick<LabelEnv, "engine">, id: string, active: boolean): Promise<void> {
  await env.engine.upsert("rules", { id, active: active ? 1 : 0 });
}

/** Deleting a rule stops it for new payments. Labels it already gave stay until you change them. */
export async function deleteRule(env: Pick<LabelEnv, "engine">, id: string): Promise<void> {
  await env.engine.remove("rules", id);
}

export interface CategoryGroup {
  flow: string;
  name: string;
  items: { key: string; name: string; transactions: number }[];
}

export function categoryGroups(db: SqlDb): CategoryGroup[] {
  const counts = new Map(db.all<{ c: string; n: number }>("SELECT category_id AS c, count(*) AS n FROM transactions WHERE deleted = 0 AND category_id IS NOT NULL GROUP BY category_id").map((r) => [r.c, r.n]));
  const groups = new Map<string, CategoryGroup>();
  for (const p of db.all<{ key: string; name: string }>("SELECT key, name FROM categories WHERE deleted = 0 AND level = 1 ORDER BY name")) groups.set(p.key, { flow: p.key, name: p.name, items: [] });
  for (const c of db.all<{ key: string; name: string }>("SELECT key, name FROM categories WHERE deleted = 0 AND level = 2 ORDER BY name")) {
    groups.get(flowOf(c.key))?.items.push({ key: c.key, name: c.name, transactions: counts.get(categoryId(c.key)) ?? 0 });
  }
  return [...groups.values()].filter((g) => g.items.length > 0);
}
