// Views for the Recurring page: every entry, its total for a month, what is due and the calendar (CR-079).
// Reads only from the local database. Money is integer paise.
import { addDays, addMonths, dayDiff } from "../agents/days";
import { openAlerts, textFor } from "../agents/alerts";
import { accountName } from "../agents/own-moves";
import { istDay } from "../agents/ledger";
import { allRecurringEdits, recurringName, recurringSource, type RecurringSource } from "../agents/recurring";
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

export type GroupId = "emis" | "subscriptions" | "bills" | "people" | "cards" | "sips" | "income";
export const RECURRING_GROUP: Record<string, GroupId> = { emi: "emis", subscription: "subscriptions", bill: "bills", person: "people", card: "cards", sip: "sips", income: "income" };
const FIXED: readonly GroupId[] = ["emis", "subscriptions", "bills", "people"];

export interface CommitmentGroup {
  id: GroupId;
  count: number;
  /** Monthly equivalent of every entry in the group. */
  monthlyPaise: number;
}

export interface RecurringEntry extends Omit<DueItem, "dueOn" | "daysUntil"> {
  group: GroupId;
  interval: string;
  monthlyPaise: number;
  dueOn: string | null;
  daysUntil: number | null;
  lastPaidOn: string | null;
  /** Paid (or received) in this calendar month. */
  paidThisMonth: boolean;
  stopped: boolean;
  source: RecurringSource;
}

export interface RecurringView {
  groups: CommitmentGroup[];
  /** EMIs, subscriptions, bills, rent and family. Not SIPs (your savings) and not card bills (the purchases already count). */
  fixedCostsPaise: number;
  /** Every entry you follow, the next due first. */
  entries: RecurringEntry[];
  /** Entries you stopped. */
  stopped: RecurringEntry[];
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

function entriesOf(db: SqlDb, today: string, only?: string): RecurringEntry[] {
  const edits = allRecurringEdits(db);
  return db
    .all<Row>(`SELECT s.*, ${LAST4} FROM recurring_series s WHERE s.deleted = 0 ${only === undefined ? "" : "AND s.id = ?"} ORDER BY COALESCE(s.next_due_on, '9999'), s.id`, only === undefined ? [] : [only])
    .map((s) => ({ s, id: str(s["id"]), stopped: edits.get(str(s["id"]))?.stopped === true }))
    .filter((x) => x.stopped || x.s["active"] === 1 || only !== undefined)
    .map(({ s, id, stopped }) => {
      const dueOn = str(s["next_due_on"]) || null;
      const lastPaidOn = str(s["last_seen_on"]) || null;
      return {
        id,
        name: recurringName(db, id, s["counterparty_id"]),
        kind: str(s["kind"]),
        group: RECURRING_GROUP[str(s["kind"])] ?? "bills",
        interval: str(s["interval"]),
        amountPaise: num(s["amount_typical_paise"]),
        monthlyPaise: (PER_MONTH[str(s["interval"])] ?? ((p: number) => p))(num(s["amount_typical_paise"])),
        dueOn,
        daysUntil: dueOn === null ? null : dayDiff(dueOn, today),
        accountLast4: typeof s["last4"] === "string" ? s["last4"] : null,
        lastPaidOn,
        paidThisMonth: lastPaidOn !== null && lastPaidOn.slice(0, 7) === today.slice(0, 7),
        stopped,
        source: recurringSource(id, edits.get(id)),
      };
    });
}

export function recurringView(db: SqlDb, now: number): RecurringView {
  const today = istDay(new Date(now).toISOString());
  const all = entriesOf(db, today);
  const entries = all.filter((e) => !e.stopped);
  const groups = [...new Set(Object.values(RECURRING_GROUP))].map((id) => {
    const mine = entries.filter((e) => e.group === id);
    return { id, count: mine.length, monthlyPaise: mine.reduce((a, e) => a + e.monthlyPaise, 0) };
  });
  const dues = upcomingDues(db, today, 62);
  const upcoming = dues.filter((d) => d.daysUntil >= 0);
  const overdue = dues.filter((d) => d.daysUntil < 0);
  const sum = (list: { amountPaise: number }[]): number => list.reduce((a, d) => a + d.amountPaise, 0);
  return {
    groups,
    fixedCostsPaise: groups.filter((g) => FIXED.includes(g.id)).reduce((a, g) => a + g.monthlyPaise, 0),
    entries,
    stopped: all.filter((e) => e.stopped),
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
    empty: all.length === 0,
  };
}

export interface RecurringDetail extends RecurringEntry {
  dayOfMonth: number | null;
  active: boolean;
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
