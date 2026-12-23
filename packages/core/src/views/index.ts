// Read models for the tab screens: pure queries over the device database. Nothing here writes.
// Money is integer paise. Months are IST calendar months (docs/05 agent 11).
import type { Row, SqlDb, SqlValue } from "../db/types";
import { addDays, addMonths, dayDiff } from "../agents/days";
import { istDay } from "../agents/ledger";
import { institutionName } from "../agents/sms-headers";
import { payeeWords } from "./payee";
import { openAlerts, textFor } from "../agents/alerts";
import { cashInHand } from "../agents/cash";
import { duplicatesOf } from "../agents/duplicates";
import { accountBalance, type BalanceBasis } from "../agents/balances";
import { netWorth, type NetWorth } from "../agents/portfolio";
import { EXPENSE, INVESTED, listOf, MONEY_IN, type ListName } from "./flow";

export const MODULE = "views" as const;

/** First instant of an IST month and of the next one, as ISO strings that compare as text. */
// Compare times in SQL with datetime(): a time stored with +05:30 and one stored as UTC (Z) do not sort as plain text.
export function monthRange(ym: string): { from: string; to: string } {
  const [y, m] = ym.split("-").map(Number) as [number, number];
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  const at = (s: string): string => new Date(Date.parse(`${s}-01T00:00:00+05:30`)).toISOString();
  return { from: at(ym), to: at(next) };
}

export const monthOf = (iso: string): string => istDay(iso).slice(0, 7);

export function shiftMonth(ym: string, by: number): string {
  const [y, m] = ym.split("-").map(Number) as [number, number];
  const idx = y * 12 + (m - 1) + by;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, "0")}`;
}

const num = (v: unknown): number => (typeof v === "number" ? v : 0);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

// ------------------------------------------------------------------ home

export type FlowGroup = "fixed" | "investments" | "daily" | "lifestyle" | "transfers" | "other";

/** Which part of the month a spending category belongs to. */
const FIXED = ["spending.rent_and_housing", "spending.bills_and_utilities", "spending.subscriptions", "spending.insurance"];
const DAILY = ["spending.food_and_dining", "spending.groceries", "spending.transport_and_fuel", "spending.health", "spending.education", "spending.personal_care", "spending.cash"];
const LIFESTYLE = ["spending.shopping", "spending.entertainment", "spending.travel", "spending.gifts_and_donations"];
const catKey = (id: string | null): string => (id ?? "").replace(/^cat:/, "");

export function groupOf(flow: string | null, categoryId: string | null): FlowGroup {
  if (flow === "emi") return "fixed";
  if (flow === "investment") return "investments";
  if (flow === "transfer_person") return "transfers";
  if (flow === "spending") {
    const k = catKey(categoryId);
    if (FIXED.includes(k)) return "fixed";
    if (DAILY.includes(k)) return "daily";
    if (LIFESTYLE.includes(k)) return "lifestyle";
  }
  return "other";
}

export interface DueItem {
  id: string;
  name: string;
  kind: string;
  amountPaise: number;
  dueOn: string;
  daysUntil: number;
  accountLast4: string | null;
}

export interface HomeView {
  month: string;
  incomePaise: number;
  spentPaise: number;
  /** Purchases that came back this month. Not income, but it is yours to spend again. */
  refundedPaise: number;
  /** Income minus spent plus refunds. */
  leftPaise: number;
  /** Money moved between your own accounts this month. Not spending and not income. */
  movedPaise: number;
  groups: Record<FlowGroup, number>;
  needsReview: number;
  dues: DueItem[];
  insights: string[];
  empty: boolean;
}

/** What the agent card says, in plain words. Derived only from the numbers on this device. */
function insightsFor(db: SqlDb, now: number, review: number, dues: DueItem[]): string[] {
  const out: string[] = [];
  if (review > 0) out.push(`${review} ${review === 1 ? "payment needs" : "payments need"} a label`);
  for (const a of openAlerts(db, now)) {
    if (a["kind"] === "price_change") out.push(alertText(db, a).body);
  }
  const soon = dues.filter((d) => d.daysUntil >= 0 && d.daysUntil <= 3).length;
  if (soon > 0) out.push(`${soon} ${soon === 1 ? "payment is" : "payments are"} due in the next 3 days`);
  return out;
}

export function upcomingDues(db: SqlDb, today: string, withinDays = 30): DueItem[] {
  const rows = db.all<Row>(
    `SELECT s.id, s.kind, s.amount_typical_paise AS amount, s.next_due_on AS due, c.name AS name, c.alias AS alias,
            (SELECT a.last4 FROM transactions t JOIN accounts a ON a.id = t.account_id
              WHERE t.recurring_id = s.id AND t.deleted = 0 ORDER BY t.occurred_at DESC LIMIT 1) AS last4
       FROM recurring_series s LEFT JOIN counterparties c ON c.id = s.counterparty_id
      WHERE s.deleted = 0 AND s.active = 1 AND s.kind != 'income' AND s.next_due_on IS NOT NULL AND s.next_due_on <= ?
      ORDER BY s.next_due_on, s.id`,
    [addDays(today, withinDays)],
  );
  return rows.map((r) => ({
    id: str(r["id"]),
    name: str(r["alias"]) || str(r["name"]) || "Recurring payment",
    kind: str(r["kind"]),
    amountPaise: num(r["amount"]),
    dueOn: str(r["due"]),
    daysUntil: dayDiff(str(r["due"]), today),
    accountLast4: typeof r["last4"] === "string" ? r["last4"] : null,
  }));
}

export function homeView(db: SqlDb, month: string, now: number): HomeView {
  const { from, to } = monthRange(month);
  const rows = db.all<Row>(
    `SELECT direction, flow_type, category_id, label_source, sum(amount_paise) AS n FROM transactions
      WHERE deleted = 0 AND status != 'excluded' AND datetime(occurred_at) >= datetime(?) AND datetime(occurred_at) < datetime(?)
      GROUP BY direction, flow_type, category_id, label_source`,
    [from, to],
  );
  const groups: Record<FlowGroup, number> = { fixed: 0, investments: 0, daily: 0, lifestyle: 0, transfers: 0, other: 0 };
  let incomePaise = 0;
  let movedPaise = 0;
  let refundedPaise = 0;
  for (const r of rows) {
    const flow = typeof r["flow_type"] === "string" ? r["flow_type"] : null;
    const n = num(r["n"]);
    if (flow === "own_move" && r["direction"] === "debit") movedPaise += n; // count each move once, on the sending side
    // Any money in from outside is income, labelled or not (views/flow.ts MONEY_IN). Refunds and own moves are not.
    const list = listOf(str(r["direction"]), flow, str(r["label_source"]) || null);
    if (list === "income") incomePaise += n;
    if (list === "refund" && r["direction"] === "credit") refundedPaise += n;
    if (list !== "expenses" && list !== "investments") continue;
    groups[groupOf(flow, typeof r["category_id"] === "string" ? r["category_id"] : null)] += n;
  }
  const spentPaise = Object.values(groups).reduce((a, b) => a + b, 0);
  const review = reviewCount(db);
  const today = istDay(new Date(now).toISOString());
  const dues = upcomingDues(db, today, 14);
  const total = db.all<{ n: number }>("SELECT count(*) AS n FROM transactions WHERE deleted = 0")[0]?.n ?? 0;
  return {
    month,
    incomePaise,
    spentPaise,
    refundedPaise,
    leftPaise: incomePaise - spentPaise + refundedPaise,
    movedPaise,
    groups,
    needsReview: review,
    dues: dues.slice(0, 5),
    insights: insightsFor(db, now, review, dues),
    empty: total === 0,
  };
}

// ------------------------------------------------------------------ activity

export type ActivityFilter = "all" | "spending" | "income" | "investments" | "own" | "review";

export interface ActivityItem {
  id: string;
  payee: string;
  categoryLabel: string;
  day: string;
  amountPaise: number;
  direction: "debit" | "credit";
  accountLast4: string | null;
  flow: string | null;
  needsReview: boolean;
  /** What this payment is, which decides its sign: only an expense has a minus. */
  list: ListName;
  time: string;
  /** Marked as a copy of another payment: shown, but not counted anywhere. */
  duplicate: boolean;
}

const FILTER_SQL: Record<ActivityFilter, string> = {
  all: "1 = 1",
  // "spending" is the Expenses list: every debit to the outside except investments (views/flow.ts).
  spending: EXPENSE,
  income: MONEY_IN,
  investments: INVESTED,
  own: "t.flow_type = 'own_move'",
  review: "t.status = 'needs_review'",
};

/** Newest first. The search matches the payee, the notes and the amount in rupees. */
export function activityList(db: SqlDb, opts: { filter?: ActivityFilter; query?: string; month?: string; limit?: number } = {}): ActivityItem[] {
  // "All" keeps marked duplicates in their place (crossed out), so a mark can be seen and taken back.
  const live = (opts.filter ?? "all") === "all" ? "(t.status != 'excluded' OR t.duplicate_of IS NOT NULL)" : "t.status != 'excluded'";
  const where = [`t.deleted = 0`, live, FILTER_SQL[opts.filter ?? "all"]];
  const params: (string | number)[] = [];
  if (opts.month) {
    const { from, to } = monthRange(opts.month);
    where.push("datetime(t.occurred_at) >= datetime(?) AND datetime(t.occurred_at) < datetime(?)");
    params.push(from, to);
  }
  const q = (opts.query ?? "").trim();
  if (q) {
    const like = `%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
    const rupees = Number(q.replace(/[,\s₹]/g, ""));
    const amount = Number.isFinite(rupees) && rupees > 0 ? Math.round(rupees * 100) : -1;
    where.push("(c.name LIKE ? ESCAPE '\\' OR c.alias LIKE ? ESCAPE '\\' OR t.notes LIKE ? ESCAPE '\\' OR t.amount_paise = ?)");
    params.push(like, like, like, amount);
  }
  return activityRows(db, where.join(" AND "), params, opts.limit ?? 200);
}

/** Payments matching a clause over `t` (and `c` for the payee), newest first. */
export function activityRows(db: SqlDb, where: string, params: readonly SqlValue[], limit = -1): ActivityItem[] {
  const rows = db.all<Row>(
    `SELECT t.id, t.occurred_at, t.amount_paise, t.direction, t.flow_type, t.label_source, t.duplicate_of, t.status, t.category_id, t.mode,
            c.name AS cname, c.alias AS calias, a.last4 AS last4, cat.name AS catname
       FROM transactions t
       LEFT JOIN counterparties c ON c.id = t.counterparty_id
       LEFT JOIN accounts a ON a.id = t.account_id
       LEFT JOIN categories cat ON cat.id = t.category_id
      WHERE ${where} ORDER BY datetime(t.occurred_at) DESC, t.id DESC LIMIT ?`,
    [...params, limit],
  );
  return rows.map((r) => ({
    id: str(r["id"]),
    payee: payeeWords(r),
    categoryLabel: r["status"] === "needs_review" ? "Needs a label" : str(r["catname"]) || "Not labelled yet",
    day: istDay(str(r["occurred_at"])),
    amountPaise: num(r["amount_paise"]),
    direction: r["direction"] === "credit" ? "credit" : "debit",
    accountLast4: typeof r["last4"] === "string" ? r["last4"] : null,
    flow: typeof r["flow_type"] === "string" ? r["flow_type"] : null,
    needsReview: r["status"] === "needs_review",
    list: listOf(str(r["direction"]), str(r["flow_type"]) || null, str(r["label_source"]) || null),
    time: istTime(str(r["occurred_at"])),
    duplicate: typeof r["duplicate_of"] === "string",
  }));
}

/** How many payments wait for a category. */
export function reviewCount(db: SqlDb): number {
  return db.all<{ n: number }>("SELECT count(*) AS n FROM transactions WHERE deleted = 0 AND status = 'needs_review'")[0]?.n ?? 0;
}

/** The month of the newest transaction, or null when there is none. */
export function latestMonth(db: SqlDb): string | null {
  const at = db.all<Row>("SELECT occurred_at FROM transactions WHERE deleted = 0 AND status != 'excluded' ORDER BY datetime(occurred_at) DESC LIMIT 1")[0]?.["occurred_at"];
  return typeof at === "string" ? monthOf(at) : null;
}

// ------------------------------------------------------------------ recurring

export interface CommitmentGroup {
  id: "emis" | "subscriptions" | "bills" | "sips" | "income";
  count: number;
  /** Monthly equivalent of every series in the group. */
  monthlyPaise: number;
}

export interface RecurringView {
  groups: CommitmentGroup[];
  /** EMIs + subscriptions + bills. SIPs are shown apart (docs/11 section 3). */
  fixedCostsPaise: number;
  upcoming: DueItem[];
  radar: { id: string; title: string; text: string }[];
  empty: boolean;
}

const PER_MONTH: Record<string, (p: number) => number> = {
  weekly: (p) => Math.round((p * 52) / 12),
  monthly: (p) => p,
  quarterly: (p) => Math.round(p / 3),
  yearly: (p) => Math.round(p / 12),
};

export function recurringView(db: SqlDb, now: number): RecurringView {
  const today = istDay(new Date(now).toISOString());
  const series = db.all<Row>(
    `SELECT s.id, s.kind, s.interval, s.amount_typical_paise AS amount,
            (SELECT t.flow_type FROM transactions t WHERE t.recurring_id = s.id AND t.deleted = 0 ORDER BY t.occurred_at DESC LIMIT 1) AS flow
       FROM recurring_series s WHERE s.deleted = 0 AND s.active = 1`,
  );
  const acc: Record<CommitmentGroup["id"], CommitmentGroup> = {
    emis: { id: "emis", count: 0, monthlyPaise: 0 },
    subscriptions: { id: "subscriptions", count: 0, monthlyPaise: 0 },
    bills: { id: "bills", count: 0, monthlyPaise: 0 },
    sips: { id: "sips", count: 0, monthlyPaise: 0 },
    income: { id: "income", count: 0, monthlyPaise: 0 },
  };
  for (const s of series) {
    const kind = str(s["kind"]);
    const id: CommitmentGroup["id"] =
      kind === "income" ? "income" : s["flow"] === "investment" ? "sips" : kind === "emi" ? "emis" : kind === "subscription" ? "subscriptions" : "bills";
    const toMonth = PER_MONTH[str(s["interval"])] ?? ((p: number) => p);
    acc[id].count += 1;
    acc[id].monthlyPaise += toMonth(num(s["amount"]));
  }
  const radar = openAlerts(db, now)
    .filter((a) => ["price_change", "low_balance", "emi_mismatch", "unusual_spend"].includes(str(a["kind"])))
    .map((a) => { const t = alertText(db, a); return { id: str(a["id"]), title: t.title, text: t.body }; });
  return {
    groups: Object.values(acc),
    fixedCostsPaise: acc.emis.monthlyPaise + acc.subscriptions.monthlyPaise + acc.bills.monthlyPaise,
    upcoming: upcomingDues(db, today, 62),
    radar,
    empty: series.length === 0,
  };
}

// ------------------------------------------------------------------ wealth

export interface HoldingItem {
  id: string;
  name: string;
  kind: string;
  source: string;
  asOf: string;
  valuePaise: number;
}

export interface WealthAccount {
  id: string;
  name: string;
  kind: string;
  last4: string | null;
  /** The balance now (the latest one a message, a statement or you gave, plus the payments after it), or null. */
  balancePaise: number | null;
  /** The day of that latest balance. It is not a live bank balance. */
  balanceDay: string | null;
  needsReview: boolean;
  /** The Cash wallet: its figure is cash in hand, not a bank balance. */
  isCash: boolean;
}

/** One slice of what you own, as a whole percent (the slices add up to 100). */
export interface WealthSlice {
  key: "cash" | "investments" | "other";
  label: string;
  paise: number;
  pct: number;
}

export interface WealthView extends NetWorth {
  loansPaise: number;
  netPaise: number;
  items: HoldingItem[];
  /** Every bank and wallet account, the ones with a known balance first. */
  accounts: WealthAccount[];
  /** Bank and cash, investments, other assets. Empty when you own nothing yet. */
  mix: WealthSlice[];
  empty: boolean;
}

/** Whole percents that add up to 100 (largest remainder), so a bar never looks short or long. */
export function percentSplit(values: number[]): number[] {
  const total = values.reduce((a, b) => a + Math.max(0, b), 0);
  if (total <= 0) return values.map(() => 0);
  const exact = values.map((v) => (Math.max(0, v) * 100) / total);
  const pct = exact.map(Math.floor);
  let left = 100 - pct.reduce((a, b) => a + b, 0);
  const order = exact.map((e, i) => [e - Math.floor(e), i] as const).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) {
    if (left-- <= 0) break;
    pct[i] = (pct[i] ?? 0) + 1;
  }
  return pct;
}

const SOURCE_LABEL: Record<string, string> = { cas: "CAS statement", excel: "Excel tracker", manual: "Added by you" };

export function wealthView(db: SqlDb): WealthView {
  const nw = netWorth(db);
  const holdings = db.all<Row>(
    `SELECT h.id, h.value_paise, h.as_of, h.source, i.name, i.kind FROM holdings h
       JOIN instruments i ON i.id = h.instrument_id WHERE h.deleted = 0 AND h.value_paise IS NOT NULL ORDER BY h.value_paise DESC`,
  );
  const others = db.all<Row>("SELECT id, kind, name, value_paise, maturity_on FROM other_assets WHERE deleted = 0 AND value_paise IS NOT NULL ORDER BY value_paise DESC");
  const items: HoldingItem[] = [
    ...holdings.map((r) => ({ id: str(r["id"]), name: str(r["name"]), kind: str(r["kind"]), source: SOURCE_LABEL[str(r["source"])] ?? "Imported", asOf: str(r["as_of"]), valuePaise: num(r["value_paise"]) })),
    ...others.map((r) => ({ id: str(r["id"]), name: str(r["name"]), kind: str(r["kind"]), source: "Excel tracker", asOf: "", valuePaise: num(r["value_paise"]) })),
  ].sort((a, b) => b.valuePaise - a.valuePaise);
  const loansPaise = db.all<{ n: number | null }>("SELECT sum(principal_paise) AS n FROM loans WHERE deleted = 0")[0]?.n ?? 0;
  const hand = cashInHand(db);
  const accounts: WealthAccount[] = db
    .all<Row>("SELECT id, display_name, institution, last4, kind, needs_review, source FROM accounts WHERE deleted = 0 AND kind IN ('bank','wallet') ORDER BY institution, id")
    .flatMap((a) => {
      const isCash = str(a["institution"]) === "Cash" && str(a["source"]) === "manual";
      if (isCash && !hand.tracking && hand.entries === 0) return [];
      return [
        {
          id: str(a["id"]),
          name: str(a["display_name"]) || str(a["institution"]),
          kind: str(a["kind"]),
          last4: typeof a["last4"] === "string" ? a["last4"] : null,
          needsReview: num(a["needs_review"]) === 1,
          isCash,
          ...(isCash ? { balancePaise: hand.tracking ? hand.inHandPaise : null, balanceDay: null } : pickBalance(balanceOf(db, str(a["id"])))),
        },
      ];
    })
    .sort((x, y) => Number(y.balancePaise !== null) - Number(x.balancePaise !== null) || (y.balancePaise ?? 0) - (x.balancePaise ?? 0));
  const parts = [
    { key: "cash" as const, label: "Bank and cash", paise: nw.cashPaise },
    { key: "investments" as const, label: "Investments", paise: nw.holdingsPaise },
    { key: "other" as const, label: "Other assets", paise: nw.otherAssetsPaise },
  ];
  const pct = percentSplit(parts.map((p) => p.paise));
  const mix = parts.map((p, i) => ({ ...p, pct: pct[i] ?? 0 })).filter((p) => p.paise > 0);
  return { ...nw, loansPaise, netPaise: nw.totalPaise - loansPaise, items, accounts, mix, empty: items.length === 0 && accounts.length === 0 };
}

export interface HoldingGroup {
  key: string;
  title: string;
  totalPaise: number;
  items: HoldingItem[];
}

const GROUP_TITLE: [string, string][] = [
  ["mutual_fund", "Mutual funds and ETFs"],
  ["equity", "Shares and trusts"],
  ["bond", "Bonds and gold bonds"],
  ["nps", "NPS"],
  ["fd", "Fixed deposits"],
  ["ppf", "PPF"],
  ["epf", "EPF"],
];

/** Holdings grouped by what they are, biggest group first, biggest holding first inside it. A long CAS (dozens of
 * shares) stays readable with a subtotal per group. */
export function groupHoldings(items: HoldingItem[]): HoldingGroup[] {
  const titles = new Map(GROUP_TITLE);
  const groups = new Map<string, HoldingGroup>();
  for (const i of items) {
    const key = titles.has(i.kind) ? i.kind : "other";
    const g = groups.get(key) ?? { key, title: titles.get(key) ?? "Other assets", totalPaise: 0, items: [] };
    g.items.push(i);
    g.totalPaise += i.valuePaise;
    groups.set(key, g);
  }
  return [...groups.values()].map((g) => ({ ...g, items: [...g.items].sort((a, b) => b.valuePaise - a.valuePaise) })).sort((a, b) => b.totalPaise - a.totalPaise);
}

// ------------------------------------------------------------------ alerts

/** The same words as the notification, with the rupee sign the screens use. */
function alertText(db: SqlDb, a: Row): { title: string; body: string } {
  const t = textFor(db, str(a["kind"]), JSON.parse(str(a["payload"]) || "{}") as Record<string, unknown>);
  return { title: t.title, body: t.body.replace(/\bRs /g, "₹") };
}

export interface AlertItem {
  id: string;
  kind: string;
  title: string;
  body: string;
  dueAt: string | null;
}

export function alertList(db: SqlDb, now: number): AlertItem[] {
  return openAlerts(db, now).map((a) => ({
    id: str(a["id"]),
    kind: str(a["kind"]),
    ...alertText(db, a),
    dueAt: typeof a["due_at"] === "string" ? a["due_at"] : null,
  }));
}
export { seedDemo } from "./demo";
export * from "./flow";

// ------------------------------------------------------------------ accounts

export interface AccountItem {
  id: string;
  kind: string;
  institution: string;
  last4: string | null;
  /** Found from a message and not yet kept by the owner. */
  needsReview: boolean;
  /** The balance now: the latest one a message, a statement line or you gave, plus the payments after it. */
  balancePaise: number | null;
  /** The day of that latest balance. */
  balanceDay: string | null;
  /** "bank": from a message or statement; "set": you set it. */
  balanceBasis: BalanceBasis | null;
  /** Payments after that balance, already added in. */
  balanceSince: number;
  /** Money that left to, and arrived from, your other accounts in the month. Not spending, not income. */
  movedOutPaise: number;
  movedInPaise: number;
  name: string;
  transactions: number;
  lastDay: string | null;
  upiIds: { id: string; value: string }[];
}

export function accountList(db: SqlDb, month?: string): AccountItem[] {
  const { from, to } = monthRange(month ?? monthOf(new Date().toISOString()));
  const rows = db.all<Row>(
    `SELECT a.id, a.kind, a.institution, a.last4, a.display_name, a.needs_review,
            (SELECT count(*) FROM transactions t WHERE t.account_id = a.id AND t.deleted = 0) AS n,
            (SELECT max(t.occurred_at) FROM transactions t WHERE t.account_id = a.id AND t.deleted = 0) AS last
       FROM accounts a WHERE a.deleted = 0 AND a.is_own = 1 ORDER BY a.institution, a.id`,
  );
  return rows.map((a) => ({
    id: str(a["id"]),
    kind: str(a["kind"]),
    institution: str(a["institution"]),
    last4: typeof a["last4"] === "string" ? a["last4"] : null,
    name: str(a["display_name"]) || str(a["institution"]),
    needsReview: num(a["needs_review"]) === 1,
    ...balanceOf(db, str(a["id"])),
    ...movedOf(db, str(a["id"]), from, to),
    transactions: num(a["n"]),
    lastDay: typeof a["last"] === "string" ? istDay(a["last"]) : null,
    upiIds: db
      .all<Row>("SELECT id, value FROM payment_ids WHERE deleted = 0 AND kind = 'upi' AND account_id = ? ORDER BY value", [str(a["id"])])
      .map((p) => ({ id: str(p["id"]), value: str(p["value"]) })),
  }));
}

const pickBalance = (b: { balancePaise: number | null; balanceDay: string | null }) => ({ balancePaise: b.balancePaise, balanceDay: b.balanceDay });

function balanceOf(db: SqlDb, id: string): { balancePaise: number | null; balanceDay: string | null; balanceBasis: BalanceBasis | null; balanceSince: number } {
  const b = accountBalance(db, id);
  return { balancePaise: b.balancePaise, balanceDay: b.anchorAt ? istDay(b.anchorAt) : null, balanceBasis: b.basis, balanceSince: b.since };
}

function movedOf(db: SqlDb, id: string, from: string, to: string): { movedOutPaise: number; movedInPaise: number } {
  const rows = db.all<Row>(
    `SELECT direction, sum(amount_paise) AS n FROM transactions WHERE deleted = 0 AND status != 'excluded' AND account_id = ? AND flow_type = 'own_move'
        AND datetime(occurred_at) >= datetime(?) AND datetime(occurred_at) < datetime(?) GROUP BY direction`,
    [id, from, to],
  );
  const n = (d: string): number => num(rows.find((r) => r["direction"] === d)?.["n"]);
  return { movedOutPaise: n("debit"), movedInPaise: n("credit") };
}

/** ab***@bank for display: the middle of a UPI ID is not needed on screen. */
export function maskUpi(value: string): string {
  const [name = "", handle = ""] = value.split("@");
  return `${name.slice(0, 2)}***${handle ? `@${handle}` : ""}`;
}

// ------------------------------------------------------------------ transaction detail

export interface CategoryOption {
  key: string;
  name: string;
  group: string;
}

/** Level 2 categories, grouped by their top level name, for the label picker. */
export function categoryOptions(db: SqlDb): CategoryOption[] {
  return db
    .all<Row>(
      `SELECT c.key, c.name, p.name AS grp FROM categories c JOIN categories p ON p.id = c.parent_id
        WHERE c.deleted = 0 AND c.level = 2 ORDER BY p.name, c.name`,
    )
    .map((r) => ({ key: str(r["key"]), name: str(r["name"]), group: str(r["grp"]) }));
}

const MODE_WORDS: Record<string, string> = { upi: "UPI", neft: "NEFT", imps: "IMPS", rtgs: "RTGS", card: "Card", atm: "ATM cash", nach: "Auto-debit", cheque: "Cheque", other: "Other" };
const SOURCE_WORDS: Record<string, string> = { sms: "Bank message", statement: "Bank statement", manual: "Added by you", excel: "Your own list" };
const LABEL_WORDS: Record<string, string> = {
  user: "You",
  ownership: "Your own accounts",
  structural: "A built-in rule",
  recurrence: "A repeating pattern",
  directory: "The merchant list",
  ml: "The learning model",
  llm: "The AI helper",
};

export interface TransactionOrigin {
  /** "Bank message", "Bank statement", ... */
  kind: string;
  /** Bank message only, null when its text is not on this device (read on another phone, or before v6). */
  message: { sender: string; bank: string | null; day: string; time: string; text: string } | null;
}

const istTime = (iso: string): string => new Date(Date.parse(iso) + 330 * 60_000).toISOString().slice(11, 16);

function originsOf(db: SqlDb, id: string): TransactionOrigin[] {
  return db
    .all<Row>(
      `SELECT ts.source, m.sender, m.body, m.received_at FROM transaction_sources ts
         LEFT JOIN sms_source m ON m.source_hash = ts.source_hash
        WHERE ts.deleted = 0 AND ts.transaction_id = ?
        ORDER BY m.received_at IS NULL, m.received_at, ts.source, ts.id`,
      [id],
    )
    .map((r) => {
      const source = str(r["source"]);
      const at = typeof r["received_at"] === "string" ? r["received_at"] : null;
      const sender = str(r["sender"]);
      const code = /^(?:[A-Z]{2}-)?([A-Z0-9]{6})/.exec(sender)?.[1] ?? "";
      return {
        kind: SOURCE_WORDS[source] ?? source,
        message: at ? { sender, bank: institutionName(code), day: istDay(at), time: istTime(at), text: str(r["body"]) } : null,
      };
    });
}

export interface TransactionDetail {
  id: string;
  payee: string;
  payeeId: string | null;
  amountPaise: number;
  direction: "debit" | "credit";
  day: string;
  time: string;
  account: string | null;
  mode: string;
  codes: string[];
  categoryKey: string | null;
  categoryName: string | null;
  flow: string | null;
  needsReview: boolean;
  confidence: number | null;
  ruleId: string | null;
  labelledBy: string;
  sources: string[];
  /** Each input this payment was read from, oldest first: a bank message, a statement line, a manual entry. */
  origins: TransactionOrigin[];
  notes: string;
  balancePaise: number | null;
  /** The other leg of a move between your own accounts, or null. */
  pairedWith: { id: string; account: string | null; day: string } | null;
  list: ListName;
  /** Set when this is marked as a copy of another record: it is not counted. */
  duplicateOf: { id: string; payee: string; day: string } | null;
  /** Copies of this record that are hidden from the totals. */
  duplicates: { id: string; day: string; time: string }[];
}

function duplicateLeg(db: SqlDb, id: unknown): TransactionDetail["duplicateOf"] {
  if (typeof id !== "string") return null;
  const o = db.all<Row>(
    `SELECT t.occurred_at, c.name AS cname, c.alias AS calias FROM transactions t LEFT JOIN counterparties c ON c.id = t.counterparty_id WHERE t.id = ? AND t.deleted = 0`,
    [id],
  )[0];
  return o ? { id, payee: payeeWords(o), day: istDay(str(o["occurred_at"])) } : null;
}

export function transactionDetail(db: SqlDb, id: string): TransactionDetail | null {
  const t = db.all<Row>(
    `SELECT t.*, c.name AS cname, c.alias AS calias, a.last4 AS last4, a.display_name AS aname, a.institution AS ainst, cat.name AS catname
       FROM transactions t LEFT JOIN counterparties c ON c.id = t.counterparty_id
       LEFT JOIN accounts a ON a.id = t.account_id LEFT JOIN categories cat ON cat.id = t.category_id
      WHERE t.id = ? AND t.deleted = 0`,
    [id],
  )[0];
  if (!t) return null;
  const sources = db.all<Row>("SELECT DISTINCT source FROM transaction_sources WHERE deleted = 0 AND transaction_id = ? ORDER BY source", [id]).map((r) => SOURCE_WORDS[str(r["source"])] ?? str(r["source"]));
  const at = str(t["occurred_at"]);
  const codes = typeof t["codes"] === "string" && t["codes"] ? (JSON.parse(t["codes"]) as string[]) : [];
  return {
    id,
    payee: payeeWords(t),
    payeeId: typeof t["counterparty_id"] === "string" ? t["counterparty_id"] : null,
    amountPaise: num(t["amount_paise"]),
    direction: t["direction"] === "credit" ? "credit" : "debit",
    day: istDay(at),
    time: istTime(at),
    account: t["last4"] ? `${str(t["aname"]) || str(t["ainst"])} xx${str(t["last4"])}` : null,
    mode: MODE_WORDS[str(t["mode"])] ?? "Other",
    codes,
    categoryKey: typeof t["category_id"] === "string" ? t["category_id"].replace(/^cat:/, "") : null,
    categoryName: typeof t["catname"] === "string" ? t["catname"] : null,
    flow: typeof t["flow_type"] === "string" ? t["flow_type"] : null,
    needsReview: t["status"] === "needs_review",
    confidence: typeof t["confidence"] === "number" ? t["confidence"] : null,
    ruleId: typeof t["rule_id"] === "string" ? t["rule_id"] : null,
    labelledBy: str(t["rule_id"]).startsWith("memory.") ? "What you taught it" : (LABEL_WORDS[str(t["label_source"])] ?? "Not labelled yet"),
    sources,
    origins: originsOf(db, id),
    notes: str(t["notes"]),
    balancePaise: typeof t["balance_after_paise"] === "number" ? t["balance_after_paise"] : null,
    pairedWith: pairedLeg(db, t["paired_with"]),
    list: listOf(str(t["direction"]), str(t["flow_type"]) || null, str(t["label_source"]) || null),
    duplicateOf: duplicateLeg(db, t["duplicate_of"]),
    duplicates: duplicatesOf(db, id),
  };
}

function pairedLeg(db: SqlDb, id: SqlValue | undefined): TransactionDetail["pairedWith"] {
  if (typeof id !== "string" || id === "-") return null;
  const o = db.all<Row>(
    `SELECT t.occurred_at, a.last4, a.display_name, a.institution FROM transactions t LEFT JOIN accounts a ON a.id = t.account_id
      WHERE t.id = ? AND t.deleted = 0`,
    [id],
  )[0];
  if (!o) return null;
  return { id, account: o["last4"] ? `${str(o["display_name"]) || str(o["institution"])} xx${str(o["last4"])}` : null, day: istDay(str(o["occurred_at"])) };
}

// ------------------------------------------------------------------ recurring calendar (S4)

export interface CalendarDue {
  id: string;
  name: string;
  kind: string;
  amountPaise: number;
}
export interface CalendarCell {
  day: string;
  dayOfMonth: number;
  items: CalendarDue[];
}
export interface DueCalendar {
  month: string;
  /** Weeks from Monday to Sunday; null pads the days of the neighbouring months. */
  weeks: (CalendarCell | null)[][];
  totalPaise: number;
  count: number;
}

const STEP: Record<string, { months?: number; days?: number }> = { weekly: { days: 7 }, monthly: { months: 1 }, quarterly: { months: 3 }, yearly: { months: 12 } };

/** Due dates of every active repeating payment in a month, found by stepping its next due date back and forward. */
export function dueCalendar(db: SqlDb, month: string): DueCalendar {
  const first = `${month}-01`;
  const last = addDays(addMonths(first, 1), -1);
  const byDay = new Map<string, CalendarDue[]>();
  let totalPaise = 0;
  let count = 0;
  const rows = db.all<Row>(
    `SELECT s.id, s.kind, s.interval, s.amount_typical_paise AS amount, s.next_due_on AS due, c.name AS name, c.alias AS alias
       FROM recurring_series s LEFT JOIN counterparties c ON c.id = s.counterparty_id
      WHERE s.deleted = 0 AND s.active = 1 AND s.kind != 'income' AND s.next_due_on IS NOT NULL`,
  );
  for (const r of rows) {
    const step = STEP[str(r["interval"])];
    if (!step) continue;
    const base = str(r["due"]);
    const at = (k: number): string => (step.days ? addDays(base, k * step.days) : addMonths(base, k * (step.months ?? 1)));
    for (let k = -400; k <= 400; k++) {
      const d = at(k);
      if (d > last) break;
      if (d < first) continue;
      const item: CalendarDue = { id: str(r["id"]), name: str(r["alias"]) || str(r["name"]) || "Recurring payment", kind: str(r["kind"]), amountPaise: num(r["amount"]) };
      byDay.set(d, [...(byDay.get(d) ?? []), item]);
      totalPaise += item.amountPaise;
      count += 1;
    }
  }
  const lead = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday first
  const days = Number(last.slice(8));
  const cells: (CalendarCell | null)[] = [...Array<null>(lead).fill(null)];
  for (let d = 1; d <= days; d++) {
    const day = `${month}-${String(d).padStart(2, "0")}`;
    cells.push({ day, dayOfMonth: d, items: byDay.get(day) ?? [] });
  }
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks: (CalendarCell | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return { month, weeks, totalPaise, count };
}
