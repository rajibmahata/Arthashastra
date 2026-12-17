// The chat tools: fixed, read-only queries over the device database. Every number an answer shows comes from here.
import type { Row, SqlDb } from "../db/types";
import { istDay } from "../agents/ledger";
import { upcomingDues, wealthView, monthRange } from "../views/index";
import { count, days, paise, type Fact } from "./facts";

const num = (v: unknown): number => (typeof v === "number" ? v : 0);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

export interface Range {
  from: string;
  to: string;
  label: string;
}
export interface Entity {
  kind: "merchant" | "category";
  id: string;
  name: string;
}
export interface TxnRef {
  id: string;
  day: string;
  payee: string;
  category: string;
  amountPaise: number;
  direction: "debit" | "credit";
}
export interface ToolResult {
  tool: string;
  params: Record<string, unknown>;
  /** Named numbers for the composer: facts.total, facts.count ... */
  facts: Record<string, Fact>;
  /** Further lines (top categories, dues ...) with their own facts. */
  rows: { label: string; fact: Fact }[];
  transactions: TxnRef[];
  /** Other numbers printed in row labels (days until a due date), so the grounding check knows them. */
  extras?: Fact[];
}

/** The same rule the Home screen uses for "spent": debits, not excluded, not own moves or refunds. */
const SPEND = "t.deleted = 0 AND t.direction = 'debit' AND t.status != 'excluded' AND COALESCE(t.flow_type, '') NOT IN ('own_move', 'refund')";
const INCOME = "t.deleted = 0 AND t.direction = 'credit' AND t.status != 'excluded' AND t.flow_type = 'income'";

function entityClause(e: Entity | undefined): { sql: string; params: string[] } {
  if (!e) return { sql: "", params: [] };
  if (e.kind === "merchant") return { sql: " AND t.counterparty_id = ?", params: [e.id] };
  return { sql: " AND (t.category_id = ? OR t.category_id IN (SELECT id FROM categories WHERE parent_id = ? AND deleted = 0))", params: [e.id, e.id] };
}

const TXN_SELECT = `SELECT t.id, t.occurred_at, t.amount_paise, t.direction, c.name AS cname, c.alias AS calias, cat.name AS catname
  FROM transactions t LEFT JOIN counterparties c ON c.id = t.counterparty_id LEFT JOIN categories cat ON cat.id = t.category_id`;

const toRef = (r: Row): TxnRef => ({
  id: str(r["id"]),
  day: istDay(str(r["occurred_at"])),
  payee: str(r["calias"]) || str(r["cname"]) || "Unknown payee",
  category: str(r["catname"]) || "Not labelled yet",
  amountPaise: num(r["amount_paise"]),
  direction: r["direction"] === "credit" ? "credit" : "debit",
});

export function monthRangeOf(ym: string, label: string): Range {
  return { ...monthRange(ym), label };
}

const LIST_LIMIT = 5;

export function spendTotal(db: SqlDb, range: Range, entity?: Entity): ToolResult {
  const e = entityClause(entity);
  const where = `${SPEND} AND t.occurred_at >= ? AND t.occurred_at < ?${e.sql}`;
  const params = [range.from, range.to, ...e.params];
  const agg = db.all<Row>(`SELECT COALESCE(sum(t.amount_paise), 0) AS n, count(*) AS c FROM transactions t WHERE ${where}`, params)[0];
  const rows = db.all<Row>(`${TXN_SELECT} WHERE ${where} ORDER BY t.amount_paise DESC, t.id LIMIT ${LIST_LIMIT}`, params);
  return { tool: "spend_total", params: { range: range.label, entity: entity?.name ?? null }, facts: { total: paise(num(agg?.["n"])), count: count(num(agg?.["c"])) }, rows: [], transactions: rows.map(toRef) };
}

export function incomeTotal(db: SqlDb, range: Range): ToolResult {
  const where = `${INCOME} AND t.occurred_at >= ? AND t.occurred_at < ?`;
  const agg = db.all<Row>(`SELECT COALESCE(sum(t.amount_paise), 0) AS n, count(*) AS c FROM transactions t WHERE ${where}`, [range.from, range.to])[0];
  const rows = db.all<Row>(`${TXN_SELECT} WHERE ${where} ORDER BY t.amount_paise DESC, t.id LIMIT ${LIST_LIMIT}`, [range.from, range.to]);
  return { tool: "income_total", params: { range: range.label }, facts: { total: paise(num(agg?.["n"])), count: count(num(agg?.["c"])) }, rows: [], transactions: rows.map(toRef) };
}

/** Spending by category label (the finest level the payment was labelled at). */
export function topCategories(db: SqlDb, range: Range, limit = 5): ToolResult {
  const r = db.all<Row>(
    `SELECT COALESCE(cat.name, 'Not labelled yet') AS name, sum(t.amount_paise) AS n
       FROM transactions t LEFT JOIN categories cat ON cat.id = t.category_id
      WHERE ${SPEND} AND t.occurred_at >= ? AND t.occurred_at < ? GROUP BY 1 ORDER BY n DESC, name LIMIT ?`,
    [range.from, range.to, limit],
  );
  const total = db.all<Row>(`SELECT COALESCE(sum(t.amount_paise), 0) AS n FROM transactions t WHERE ${SPEND} AND t.occurred_at >= ? AND t.occurred_at < ?`, [range.from, range.to])[0];
  return { tool: "top_categories", params: { range: range.label }, facts: { total: paise(num(total?.["n"])) }, rows: r.map((x) => ({ label: str(x["name"]), fact: paise(num(x["n"])) })), transactions: [] };
}

export function topMerchants(db: SqlDb, range: Range, limit = 5): ToolResult {
  const r = db.all<Row>(
    `SELECT COALESCE(NULLIF(c.alias, ''), c.name, 'Unknown payee') AS name, sum(t.amount_paise) AS n
       FROM transactions t LEFT JOIN counterparties c ON c.id = t.counterparty_id
      WHERE ${SPEND} AND t.occurred_at >= ? AND t.occurred_at < ? GROUP BY t.counterparty_id ORDER BY n DESC, name LIMIT ?`,
    [range.from, range.to, limit],
  );
  return { tool: "top_merchants", params: { range: range.label }, facts: {}, rows: r.map((x) => ({ label: str(x["name"]), fact: paise(num(x["n"])) })), transactions: [] };
}

export function largestPayments(db: SqlDb, range: Range, limit = LIST_LIMIT): ToolResult {
  const rows = db.all<Row>(`${TXN_SELECT} WHERE ${SPEND} AND t.occurred_at >= ? AND t.occurred_at < ? ORDER BY t.amount_paise DESC, t.id LIMIT ?`, [range.from, range.to, limit]);
  return { tool: "largest_payments", params: { range: range.label }, facts: {}, rows: [], transactions: rows.map(toRef) };
}

export function listTransactions(db: SqlDb, range: Range, entity?: Entity): ToolResult {
  const e = entityClause(entity);
  const where = `t.deleted = 0 AND t.status != 'excluded' AND t.occurred_at >= ? AND t.occurred_at < ?${e.sql}`;
  const params = [range.from, range.to, ...e.params];
  const total = db.all<Row>(`SELECT count(*) AS c FROM transactions t WHERE ${where}`, params)[0];
  const rows = db.all<Row>(`${TXN_SELECT} WHERE ${where} ORDER BY t.occurred_at DESC, t.id DESC LIMIT ${LIST_LIMIT}`, params);
  return { tool: "list_transactions", params: { range: range.label, entity: entity?.name ?? null }, facts: { count: count(num(total?.["c"])) }, rows: [], transactions: rows.map(toRef) };
}

export function dues(db: SqlDb, today: string, withinDays = 30): ToolResult {
  const items = upcomingDues(db, today, withinDays);
  return {
    tool: "upcoming_dues",
    params: { withinDays },
    facts: { count: count(items.length), total: paise(items.reduce((a, d) => a + d.amountPaise, 0)) },
    rows: items.slice(0, 5).map((d) => ({ label: `${d.name} (in ${d.daysUntil} ${d.daysUntil === 1 ? "day" : "days"})`, fact: paise(d.amountPaise) })),
    transactions: [],
    extras: [days(withinDays), ...items.slice(0, 5).map((d) => days(d.daysUntil))],
  };
}

export function netWorthNow(db: SqlDb): ToolResult {
  const w = wealthView(db);
  return { tool: "net_worth", params: {}, facts: { total: paise(w.totalPaise), loans: paise(w.loansPaise), net: paise(w.netPaise) }, rows: [], transactions: [] };
}

export function compareSpend(db: SqlDb, a: Range, b: Range): ToolResult {
  const total = (r: Range): number => num(db.all<Row>(`SELECT COALESCE(sum(t.amount_paise), 0) AS n FROM transactions t WHERE ${SPEND} AND t.occurred_at >= ? AND t.occurred_at < ?`, [r.from, r.to])[0]?.["n"]);
  const x = total(a);
  const y = total(b);
  return {
    tool: "compare_spend",
    params: { a: a.label, b: b.label },
    facts: { a: paise(x), b: paise(y), diff: paise(Math.abs(x - y)) },
    rows: [],
    transactions: [],
  };
}

export function leftToSpend(db: SqlDb, range: Range): ToolResult {
  const income = num(db.all<Row>(`SELECT COALESCE(sum(t.amount_paise), 0) AS n FROM transactions t WHERE ${INCOME} AND t.occurred_at >= ? AND t.occurred_at < ?`, [range.from, range.to])[0]?.["n"]);
  const spent = num(db.all<Row>(`SELECT COALESCE(sum(t.amount_paise), 0) AS n FROM transactions t WHERE ${SPEND} AND t.occurred_at >= ? AND t.occurred_at < ?`, [range.from, range.to])[0]?.["n"]);
  return { tool: "left_to_spend", params: { range: range.label }, facts: { income: paise(income), spent: paise(spent), left: paise(income - spent) }, rows: [], transactions: [] };
}

/** Names the user may refer to: counterparties (with their alias) and categories. */
export function findEntity(db: SqlDb, question: string): Entity | undefined {
  const q = ` ${question.toLowerCase().replace(/[^a-z0-9 ]+/g, " ")} `;
  const merchants = db
    .all<Row>("SELECT id, name, alias FROM counterparties WHERE deleted = 0")
    .flatMap((r) => [str(r["alias"]), str(r["name"])].filter((n) => n.length >= 3).map((n) => ({ id: str(r["id"]), name: str(r["alias"]) || str(r["name"]), term: n.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").trim() })))
    .filter((m) => m.term.length >= 3 && q.includes(` ${m.term} `));
  const STOP = new Set(["and", "other", "the"]);
  const categories = db
    .all<Row>("SELECT id, name FROM categories WHERE deleted = 0 AND level >= 2")
    .flatMap((r) => {
      const clean = str(r["name"]).toLowerCase().replace(/[^a-z0-9 ]+/g, " ").trim();
      const words = clean.split(" ").filter((w) => w.length >= 4 && !STOP.has(w));
      return [clean, ...words].map((term) => ({ id: str(r["id"]), name: str(r["name"]), term }));
    })
    .filter((c) => c.term.length >= 3 && q.includes(` ${c.term} `));
  const best = <T extends { term: string }>(xs: T[]): T | undefined => [...xs].sort((a, b) => b.term.length - a.term.length)[0];
  const m = best(merchants);
  const c = best(categories);
  if (m && (!c || m.term.length >= c.term.length)) return { kind: "merchant", id: m.id, name: m.name };
  if (c) return { kind: "category", id: c.id, name: c.name };
  return undefined;
}

export { days };
