// What recurring costs come to in one month (CR-096, decision 034): what was really paid, and for this month what is
// still to come. The Recurring page and the monthly report both read it, so they show the same figures.
//
// A month counts:
// - payments that belong to an entry you follow, and what you said you paid yourself;
// - payments to your regular shops.
// Card bills, money coming in and payments the app could not label are in no total. A payment counts in the month you
// moved it to (COUNTS_AT), as everywhere else. A yearly cost counts in full in its own month: nothing is an average here,
// apart from what your shops may still cost this month.
import { addMonths, dayDiff } from "../agents/days";
import { istDay } from "../agents/ledger";
import { purposeName, type Purpose, type Side } from "../agents/purposes";
import { allRecurringEdits } from "../agents/recurring";
import { regularShops, SHOP, SHOP_PAYMENT, type RegularShop } from "../agents/regular-shops";
import type { SqlDb } from "../db/types";
import { COUNTS_AT, MONEY_OUT } from "./flow";
import { dueCalendar, entriesOf, type RecurringEntry } from "./recurring";

/** How many months the graph shows. */
const HISTORY = 6;

export interface MonthLine {
  /** Opens the item: an entry id, or "shop:<payee id>". */
  id: string;
  name: string;
  purpose: Purpose;
  purposeName: string;
  /** "late": the day has passed and no payment was seen. "due": still to come. "shop": a shop you go to again this month. */
  state: "late" | "due" | "shop" | "paid";
  /** Really paid in this month. */
  paidPaise: number;
  /** Expected before the month ends. 0 when nothing is, or when the amount is not known. */
  toComePaise: number;
  /** How many days it was paid on in this month. */
  times: number;
  /** The newest payment: of this month when it was paid in it, otherwise the one before. */
  last: { day: string; paise: number } | null;
  dueOn: string | null;
  daysUntil: number | null;
  /** What a month at this shop usually costs. Null for everything else. */
  usualPaise: number | null;
  /** More (+) or less (-) than the month before. Null when it was not paid in that month. */
  changePaise: number | null;
}

export interface MonthSection {
  /** Paid and still to come. */
  totalPaise: number;
  paidPaise: number;
  toComePaise: number;
  /** Still to come first, the late ones on top; then shops; then what is paid, the largest first. */
  lines: MonthLine[];
}

export interface MonthBar {
  month: string;
  expensesPaise: number;
  investmentsPaise: number;
}

export interface RecurringMonth {
  /** "2026-12" */
  month: string;
  current: boolean;
  totalPaise: number;
  paidPaise: number;
  toComePaise: number;
  expenses: MonthSection;
  investments: MonthSection;
  /** The total of the month before, or null when the app has no recurring payment from then. */
  beforePaise: number | null;
  /** The first month with a recurring payment, or this month. */
  firstMonth: string;
  /** Up to 6 months, the oldest first, ending with this month. */
  history: MonthBar[];
}

interface Paid {
  day: string;
  paise: number;
  /** The payment happened in an earlier month and you moved it to this one. */
  movedIn: boolean;
}
type ByMonth = Map<string, Paid[]>;
interface Item {
  id: string;
  name: string;
  purpose: Purpose;
  side: Side;
  paid: ByMonth;
  /** Newest payment, by the day it happened. */
  last: Paid | null;
  entry: RecurringEntry | null;
  shop: RegularShop | null;
}

const sum = (list: readonly Paid[]): number => list.reduce((a, p) => a + p.paise, 0);

function itemsOf(db: SqlDb, now: number, today: string): Item[] {
  const paid = new Map<string, ByMonth>();
  const add = (id: string, day: string, month: string, paise: number): void => {
    let months = paid.get(id);
    if (!months) paid.set(id, (months = new Map()));
    months.set(month, [...(months.get(month) ?? []), { day, paise, movedIn: month > day.slice(0, 7) }]);
  };
  type Row = { id: string; at: string; counts: string; paise: number };
  const read = (sql: string, params: string[] = []): void => {
    for (const r of db.all<Row>(sql, params)) add(r.id, istDay(r.at), istDay(r.counts).slice(0, 7), r.paise);
  };
  read(`SELECT t.recurring_id AS id, t.occurred_at AS at, ${COUNTS_AT} AS counts, t.amount_paise AS paise FROM transactions t WHERE ${MONEY_OUT} AND t.recurring_id IS NOT NULL`);
  const shops = regularShops(db, now).filter((s) => !s.stopped);
  for (const s of shops) {
    read(`SELECT '${SHOP}' || t.counterparty_id AS id, t.occurred_at AS at, ${COUNTS_AT} AS counts, t.amount_paise AS paise FROM transactions t WHERE ${SHOP_PAYMENT} AND t.counterparty_id = ? AND datetime(t.occurred_at) <= datetime(?)`, [s.id.slice(SHOP.length), new Date(now).toISOString()]);
  }
  const entries = entriesOf(db, today, undefined, true).filter((e) => !e.stopped && e.purpose !== null);
  // What you said you paid, unless the app also read that payment.
  const edits = allRecurringEdits(db);
  for (const e of entries) {
    const edit = edits.get(e.id);
    const said = edit?.paidLog ?? (edit?.paidOn ? [{ day: edit.paidOn, paise: e.amountPaise }] : []);
    const read = [...(paid.get(e.id)?.values() ?? [])].flat().map((p) => p.day);
    const near = e.interval === "weekly" ? 3 : 15;
    for (const p of said) if (!read.some((d) => Math.abs(dayDiff(d, p.day)) <= near)) add(e.id, p.day, p.day.slice(0, 7), p.paise);
  }
  const made = (id: string): Pick<Item, "paid" | "last"> => {
    const months = paid.get(id) ?? new Map<string, Paid[]>();
    return { paid: months, last: [...months.values()].flat().sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0))[0] ?? null };
  };
  const out: Item[] = [];
  for (const e of entries) {
    if (e.purpose === null || (e.list !== "expense" && e.list !== "investment")) continue;
    out.push({ id: e.id, name: e.name, purpose: e.purpose, side: e.list, entry: e, shop: null, ...made(e.id) });
  }
  for (const s of shops) out.push({ id: s.id, name: s.name, purpose: s.purpose, side: s.side, entry: null, shop: s, ...made(s.id) });
  return out;
}

/** Entry id to the days it is due in this month and not paid yet. */
function openDues(db: SqlDb, month: string, items: Item[]): Map<string, number> {
  const days = new Map<string, string[]>();
  for (const c of dueCalendar(db, month).weeks.flat()) for (const it of c?.items ?? []) days.set(it.id, [...(days.get(it.id) ?? []), c!.day]);
  const out = new Map<string, number>();
  for (const { id, entry: e, paid } of items) {
    if (!e?.active) continue;
    const here = paid.get(month) ?? [];
    let open: number;
    // The tracker gives an EMI without its day.
    if (e.dueOn === null) open = e.interval === "monthly" && here.length === 0 ? 1 : 0;
    else {
      const due = e.dueOn;
      const inMonth = (days.get(id) ?? []).filter((d) => d >= due).length;
      // One you paid at the end of last month and moved to this one is this month's payment.
      open = Math.max(due < `${month}-01` ? 1 : 0, inMonth - here.filter((p) => p.movedIn).length);
    }
    if (open > 0) out.set(id, open);
  }
  return out;
}

const RANK: Record<MonthLine["state"], number> = { late: 0, due: 1, shop: 2, paid: 3 };

function sectionOf(db: SqlDb, items: Item[], side: Side, month: string, dues: Map<string, number> | null): MonthSection {
  const before = addMonths(`${month}-01`, -1).slice(0, 7);
  const names = new Map<Purpose, string>();
  const lines: MonthLine[] = [];
  for (const i of items) {
    if (i.side !== side) continue;
    const here = i.paid.get(month) ?? [];
    const paidPaise = sum(here);
    const prev = i.paid.get(before);
    if (!names.has(i.purpose)) names.set(i.purpose, purposeName(db, i.purpose));
    const newest = [...here].sort((a, b) => (a.day < b.day ? 1 : -1))[0];
    const base: MonthLine = {
      id: i.id,
      name: i.name,
      purpose: i.purpose,
      purposeName: names.get(i.purpose)!,
      state: "paid",
      paidPaise,
      toComePaise: 0,
      times: new Set(here.map((p) => p.day)).size,
      last: newest ? { day: newest.day, paise: newest.paise } : null,
      dueOn: null,
      daysUntil: null,
      usualPaise: i.shop?.monthlyPaise ?? null,
      changePaise: prev ? paidPaise - sum(prev) : null,
    };
    const last = i.last ? { day: i.last.day, paise: i.last.paise } : null;
    // A shop you go to once a month is done after that visit.
    if (dues && i.shop && !(i.shop.visits === 1 && here.length > 0)) {
      lines.push({ ...base, state: "shop", last, toComePaise: Math.max(0, i.shop.monthlyPaise - paidPaise) });
      continue;
    }
    const open = dues?.get(i.id) ?? 0;
    if (open > 0) {
      const e = i.entry!;
      lines.push({ ...base, state: e.daysUntil !== null && e.daysUntil < 0 ? "late" : "due", paidPaise: 0, times: 0, last, toComePaise: e.amountPaise * open, dueOn: e.dueOn, daysUntil: e.daysUntil, changePaise: null });
    }
    if (here.length > 0) lines.push(base);
  }
  lines.sort(
    (a, b) =>
      RANK[a.state] - RANK[b.state] ||
      (a.state === "late" || a.state === "due" ? ((a.dueOn ?? "9999") < (b.dueOn ?? "9999") ? -1 : (a.dueOn ?? "9999") > (b.dueOn ?? "9999") ? 1 : 0) : 0) ||
      b.paidPaise - a.paidPaise ||
      b.toComePaise - a.toComePaise ||
      (a.id < b.id ? -1 : 1),
  );
  const paidPaise = lines.reduce((a, l) => a + l.paidPaise, 0);
  const toComePaise = lines.reduce((a, l) => a + l.toComePaise, 0);
  return { totalPaise: paidPaise + toComePaise, paidPaise, toComePaise, lines };
}

/** Recurring costs of one month, "2026-11". Without a month, or for one that has not come yet, this month. */
export function recurringMonth(db: SqlDb, now: number, month?: string | null): RecurringMonth {
  const today = istDay(new Date(now).toISOString());
  const thisMonth = today.slice(0, 7);
  const at = month && month < thisMonth ? month : thisMonth;
  const items = itemsOf(db, now, today);
  const dues = openDues(db, thisMonth, items);
  const both = (m: string): { expenses: MonthSection; investments: MonthSection } => {
    const open = m === thisMonth ? dues : null;
    return { expenses: sectionOf(db, items, "expense", m, open), investments: sectionOf(db, items, "investment", m, open) };
  };
  const back = (m: string, n: number): string => addMonths(`${m}-01`, -n).slice(0, 7);
  const firstMonth = items.flatMap((i) => [...i.paid.keys()]).reduce((a, m) => (m < a ? m : a), thisMonth);
  const shown = both(at);
  const before = both(back(at, 1));
  const history: MonthBar[] = [];
  for (let n = HISTORY - 1; n >= 0; n--) {
    const m = back(thisMonth, n);
    if (m < firstMonth) continue;
    const s = m === at ? shown : both(m);
    history.push({ month: m, expensesPaise: s.expenses.totalPaise, investmentsPaise: s.investments.totalPaise });
  }
  return {
    month: at,
    current: at === thisMonth,
    totalPaise: shown.expenses.totalPaise + shown.investments.totalPaise,
    paidPaise: shown.expenses.paidPaise + shown.investments.paidPaise,
    toComePaise: shown.expenses.toComePaise + shown.investments.toComePaise,
    ...shown,
    beforePaise: back(at, 1) < firstMonth ? null : before.expenses.totalPaise + before.investments.totalPaise,
    firstMonth,
    history,
  };
}
