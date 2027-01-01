// Views for the Recurring page: every entry, its total for a month, what is due and the calendar (CR-079).
// Reads only from the local database. Money is integer paise.
import { addDays, addMonths, dayDiff, monthWeeks } from "../agents/days";
import { openAlerts, textFor } from "../agents/alerts";
import { accountName } from "../agents/own-moves";
import { istDay } from "../agents/ledger";
import { EXPENSE_PURPOSES, kindOfLabel, purposeName, purposeOfCategory, purposeOfKind, sideOf, type Purpose, type Side } from "../agents/purposes";
import { allRecurringEdits, recurringName, recurringSource, type RecurringEdit, type RecurringSource } from "../agents/recurring";
import { regularShops, type RegularShop } from "../agents/regular-shops";
import type { Row, SqlDb } from "../db/types";

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number => (typeof v === "number" ? v : 0);

export interface DueItem {
  id: string;
  name: string;
  kind: string;
  /** 0 when the amount is not known. */
  amountPaise: number;
  dueOn: string;
  daysUntil: number;
  accountLast4: string | null;
}

/** One purpose with everything in it: commitments with a due date, and shops with a usual month. */
export interface PurposeGroup {
  id: Purpose;
  name: string;
  monthlyPaise: number;
  entries: RecurringEntry[];
  shops: RegularShop[];
}
export interface RecurringSection {
  monthlyPaise: number;
  groups: PurposeGroup[];
}

export interface RecurringEntry extends Omit<DueItem, "dueOn" | "daysUntil"> {
  /** What it is for. Null for a card bill and money coming in, and for a payment the app could not label. */
  purpose: Purpose | null;
  /** Which list it is in. "unsorted" waits for you and is in no total; "card" and "income" are never in one. */
  list: Side | "unsorted" | "card" | "income";
  interval: string;
  monthlyPaise: number;
  dueOn: string | null;
  daysUntil: number | null;
  lastPaidOn: string | null;
  /** Paid (or received) in this calendar month. */
  paidThisMonth: boolean;
  /** False when it has missed two periods, or you stopped it. */
  active: boolean;
  stopped: boolean;
  source: RecurringSource;
}

export interface RecurringView {
  expenses: RecurringSection;
  investments: RecurringSection;
  /** The part of the expenses with a due date: without the shops, whose month is an average. */
  fixedCostsPaise: number;
  /** Every entry you follow, the next due first. */
  entries: RecurringEntry[];
  /** Entries you stopped. */
  stopped: RecurringEntry[];
  stoppedShops: RegularShop[];
  upcoming: DueItem[];
  overdue: DueItem[];
  /** Due today or in the next 6 days. */
  weekPaise: number;
  overduePaise: number;
  radar: { id: string; title: string; text: string }[];
  empty: boolean;
}

const PER_MONTH: Record<string, (p: number) => number> = {
  weekly: (p) => Math.round((p * 52) / 12),
  monthly: (p) => p,
  quarterly: (p) => Math.round(p / 3),
  halfyearly: (p) => Math.round(p / 6),
  yearly: (p) => Math.round(p / 12),
};

const LAST4 = `(SELECT a.last4 FROM transactions t JOIN accounts a ON a.id = t.account_id
  WHERE t.recurring_id = s.id AND t.deleted = 0 ORDER BY datetime(t.occurred_at) DESC, t.id DESC LIMIT 1) AS last4`;
const CATEGORY = `(SELECT t.category_id FROM transactions t WHERE t.recurring_id = s.id AND t.deleted = 0 AND t.category_id IS NOT NULL
  ORDER BY datetime(t.occurred_at) DESC, t.id DESC LIMIT 1) AS category`;

/** What an entry is for: your word, then the label of its payments, then its kind when it has no labelled payment but you
 * or the tracker said what it is. */
function purposeOf(id: string, kind: string, category: string | null, edit: RecurringEdit | undefined): Purpose | null {
  if (kind === "card" || kind === "income") return null;
  if (edit?.purpose) return edit.purpose;
  const labelled = purposeOfCategory(category);
  const sameKind = !edit?.kind || edit.kind === kindOfLabel((category ?? "").replace(/^cat:/, "").split(".")[0]!, category ?? "");
  if (labelled && sameKind) return labelled;
  const source = recurringSource(id, edit);
  if (source === "payments" && !edit?.kind) return null;
  return id.startsWith("premium:") && !edit?.kind ? "insurance" : purposeOfKind(kind);
}

export function upcomingDues(db: SqlDb, today: string, withinDays = 30): DueItem[] {
  return db
    .all<Row>(
      `SELECT s.id, s.kind, s.counterparty_id, s.amount_typical_paise AS amount, s.next_due_on AS due, ${LAST4} FROM recurring_series s
        WHERE s.deleted = 0 AND s.active = 1 AND s.kind != 'income' AND s.next_due_on IS NOT NULL AND s.next_due_on <= ? ORDER BY s.next_due_on, s.id`,
      [addDays(today, withinDays)],
    )
    .map((r) => ({
      id: str(r["id"]),
      name: recurringName(db, str(r["id"]), r["counterparty_id"]),
      kind: str(r["kind"]),
      amountPaise: num(r["amount"]),
      dueOn: str(r["due"]),
      daysUntil: dayDiff(str(r["due"]), today),
      accountLast4: typeof r["last4"] === "string" ? r["last4"] : null,
    }));
}

/** Every entry. `ended` adds the ones with no payment for two periods: they still cost money in their own months. */
export function entriesOf(db: SqlDb, today: string, only?: string, ended = false): RecurringEntry[] {
  const edits = allRecurringEdits(db);
  return db
    .all<Row>(`SELECT s.*, ${LAST4}, ${CATEGORY} FROM recurring_series s WHERE s.deleted = 0 ${only === undefined ? "" : "AND s.id = ?"} ORDER BY COALESCE(s.next_due_on, '9999'), s.id`, only === undefined ? [] : [only])
    .map((s) => ({ s, id: str(s["id"]), stopped: edits.get(str(s["id"]))?.stopped === true }))
    .filter((x) => x.stopped || x.s["active"] === 1 || ended || only !== undefined)
    .map(({ s, id, stopped }) => {
      const dueOn = str(s["next_due_on"]) || null;
      const lastPaidOn = str(s["last_seen_on"]) || null;
      const kind = str(s["kind"]);
      const purpose = purposeOf(id, kind, typeof s["category"] === "string" ? s["category"] : null, edits.get(id));
      return {
        id,
        name: recurringName(db, id, s["counterparty_id"]),
        kind,
        purpose,
        list: kind === "card" || kind === "income" ? kind : purpose === null ? ("unsorted" as const) : sideOf(purpose),
        interval: str(s["interval"]),
        amountPaise: num(s["amount_typical_paise"]),
        monthlyPaise: (PER_MONTH[str(s["interval"])] ?? ((p: number) => p))(num(s["amount_typical_paise"])),
        dueOn,
        daysUntil: dueOn === null ? null : dayDiff(dueOn, today),
        accountLast4: typeof s["last4"] === "string" ? s["last4"] : null,
        lastPaidOn,
        paidThisMonth: lastPaidOn !== null && lastPaidOn.slice(0, 7) === today.slice(0, 7),
        active: s["active"] === 1 && !stopped,
        stopped,
        source: recurringSource(id, edits.get(id)),
      };
    });
}

const EXPENSE_ORDER = new Map(EXPENSE_PURPOSES.map((p, i) => [p.id, i]));

function sectionOf(db: SqlDb, side: Side, entries: RecurringEntry[], shops: RegularShop[]): RecurringSection {
  const groups = new Map<Purpose, PurposeGroup>();
  const at = (id: Purpose): PurposeGroup => {
    let g = groups.get(id);
    if (!g) groups.set(id, (g = { id, name: purposeName(db, id), monthlyPaise: 0, entries: [], shops: [] }));
    return g;
  };
  for (const e of entries) {
    if (e.list !== side) continue;
    const g = at(e.purpose!);
    g.entries.push(e);
    g.monthlyPaise += e.monthlyPaise;
  }
  for (const s of shops) {
    if (s.side !== side) continue;
    const g = at(s.purpose);
    g.shops.push(s);
    g.monthlyPaise += s.monthlyPaise;
  }
  const list = [...groups.values()].sort((a, b) => (EXPENSE_ORDER.get(a.id) ?? 0) - (EXPENSE_ORDER.get(b.id) ?? 0) || b.monthlyPaise - a.monthlyPaise || (a.id < b.id ? -1 : 1));
  return { monthlyPaise: list.reduce((a, g) => a + g.monthlyPaise, 0), groups: list };
}

export function recurringView(db: SqlDb, now: number): RecurringView {
  const today = istDay(new Date(now).toISOString());
  const all = entriesOf(db, today);
  const entries = all.filter((e) => !e.stopped);
  const everyShop = regularShops(db, now);
  const shops = everyShop.filter((s) => !s.stopped);
  const dues = upcomingDues(db, today, 62);
  const upcoming = dues.filter((d) => d.daysUntil >= 0);
  const overdue = dues.filter((d) => d.daysUntil < 0);
  const sum = (list: { amountPaise: number }[]): number => list.reduce((a, d) => a + d.amountPaise, 0);
  return {
    expenses: sectionOf(db, "expense", entries, shops),
    investments: sectionOf(db, "investment", entries, shops),
    fixedCostsPaise: entries.filter((e) => e.list === "expense").reduce((a, e) => a + e.monthlyPaise, 0),
    entries,
    stopped: all.filter((e) => e.stopped),
    stoppedShops: everyShop.filter((s) => s.stopped),
    upcoming,
    overdue,
    weekPaise: sum(upcoming.filter((d) => d.daysUntil <= 6)),
    overduePaise: sum(overdue),
    radar: openAlerts(db, now)
      .filter((a) => ["price_change", "low_balance", "emi_mismatch", "unusual_spend"].includes(str(a["kind"])))
      .map((a) => {
        const t = textFor(db, str(a["kind"]), JSON.parse(str(a["payload"]) || "{}") as Record<string, unknown>);
        return { id: str(a["id"]), title: t.title, text: t.body };
      }),
    empty: all.length === 0 && everyShop.length === 0,
  };
}

export interface RecurringDetail extends RecurringEntry {
  dayOfMonth: number | null;
  payments: { id: string; day: string; amountPaise: number; account: string | null }[];
}

/** One entry with the payments behind it, newest first. */
export function recurringDetail(db: SqlDb, id: string, now: number): RecurringDetail | null {
  const entry = entriesOf(db, istDay(new Date(now).toISOString()), id)[0];
  if (!entry) return null;
  const s = db.all<Row>("SELECT day_of_period, active FROM recurring_series WHERE id = ?", [id])[0]!;
  const payments = db
    .all<Row>("SELECT id, occurred_at, amount_paise, account_id FROM transactions WHERE deleted = 0 AND status != 'excluded' AND recurring_id = ? ORDER BY datetime(occurred_at) DESC, id DESC", [id])
    .map((t) => ({ id: str(t["id"]), day: istDay(str(t["occurred_at"])), amountPaise: num(t["amount_paise"]), account: typeof t["account_id"] === "string" ? accountName(db, t["account_id"]) : null }));
  return { ...entry, dayOfMonth: typeof s["day_of_period"] === "number" ? s["day_of_period"] : null, active: s["active"] === 1, payments };
}

// ------------------------------------------------------------------ calendar (S4)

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

const STEP: Record<string, { months?: number; days?: number }> = { weekly: { days: 7 }, monthly: { months: 1 }, quarterly: { months: 3 }, halfyearly: { months: 6 }, yearly: { months: 12 } };

/** Due dates of every active entry in a month, found by stepping its next due date back and forward. An entry is not shown
 * before the month of its first payment. */
export function dueCalendar(db: SqlDb, month: string): DueCalendar {
  const first = `${month}-01`;
  const last = addDays(addMonths(first, 1), -1);
  const byDay = new Map<string, CalendarDue[]>();
  let totalPaise = 0;
  let count = 0;
  const rows = db.all<Row>(
    `SELECT s.id, s.kind, s.interval, s.counterparty_id, s.day_of_period, s.last_seen_on, s.amount_typical_paise AS amount, s.next_due_on AS due,
            (SELECT min(datetime(t.occurred_at)) FROM transactions t WHERE t.recurring_id = s.id AND t.deleted = 0) AS started
       FROM recurring_series s WHERE s.deleted = 0 AND s.active = 1 AND s.kind != 'income' AND s.next_due_on IS NOT NULL`,
  );
  for (const r of rows) {
    const step = STEP[str(r["interval"])];
    if (!step) continue;
    const base = str(r["due"]);
    const starts = [base, str(r["last_seen_on"]), r["started"] ? istDay(`${str(r["started"]).replace(" ", "T")}Z`) : ""].filter(Boolean).sort()[0]!;
    if (last < starts) continue;
    const dom = typeof r["day_of_period"] === "number" ? r["day_of_period"] : Number(base.slice(8, 10));
    const at = (k: number): string => {
      if (k === 0) return base;
      if (step.days) return addDays(base, k * step.days);
      const start = addMonths(`${base.slice(0, 7)}-01`, k * step.months!);
      const end = Number(addDays(addMonths(start, 1), -1).slice(8, 10));
      return `${start.slice(0, 7)}-${String(Math.min(dom, end)).padStart(2, "0")}`;
    };
    for (let k = -400; k <= 400; k++) {
      const d = at(k);
      if (d > last) break;
      if (d < first || d.slice(0, 7) < starts.slice(0, 7)) continue;
      const item: CalendarDue = { id: str(r["id"]), name: recurringName(db, str(r["id"]), r["counterparty_id"]), kind: str(r["kind"]), amountPaise: num(r["amount"]) };
      byDay.set(d, [...(byDay.get(d) ?? []), item]);
      totalPaise += item.amountPaise;
      count += 1;
    }
  }
  const weeks = monthWeeks(month).map((w) => w.map((day) => (day ? { day, dayOfMonth: Number(day.slice(8)), items: byDay.get(day) ?? [] } : null)));
  return { month, weeks, totalPaise, count };
}
