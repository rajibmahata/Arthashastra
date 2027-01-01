// What the Alerts page, the bell and the pop-up show (CR-093, decision 031). Reads only from the local database.
// Money is integer paise.
import { alertKind, mutedKinds, openAlerts, payloadOf, textFor, weekdayName } from "../agents/alerts";
import { leastToPay } from "../agents/bill-notices";
import { dayDiff } from "../agents/days";
import { findHabits, habitChoice, type MonthCost } from "../agents/habits";
import { istDay } from "../agents/ledger";
import type { Row, SqlDb } from "../db/types";
import { recurringDetail } from "./recurring";

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number => (typeof v === "number" ? v : 0);

export function alertText(db: SqlDb, a: Row, now?: number): { title: string; body: string } {
  const t = textFor(db, alertKind(db, a), payloadOf(a), now);
  return { title: t.title, body: t.body.replace(/\bRs /g, "₹") };
}

/** Investments first: they are yours to keep. Then what is due, then the usual shops, then what to check. */
export type AlertGroup = "investments" | "dues" | "regular" | "checks";

export interface AlertDue {
  seriesId: string;
  name: string;
  /** What the repeating payment is: emi, bill, sip ... */
  kind: string;
  /** 0 when the amount is not known. */
  amountPaise: number;
  dueOn: string;
  daysUntil: number;
  /** The least to pay, when the bank named it. */
  leastPaise: number | null;
  interval: string;
  accountLast4: string | null;
  lastPaidOn: string | null;
  lastPaidPaise: number | null;
  /** The lowest and highest of the last payments, when they differ. */
  range: { lowPaise: number; highPaise: number } | null;
}

export interface AlertRegular {
  payeeId: string;
  name: string;
  /** The name of its category, such as Groceries. */
  category: string | null;
  /** "Sunday" */
  weekday: string;
  on: string;
  daysUntil: number;
  /** Paid on this many of the last 8 such days. */
  visits: number;
  lowPaise: number;
  highPaise: number;
  monthlyPaise: number;
  months: MonthCost[];
  thisMonthPaise: number;
  planPaise: number | null;
}

export interface AlertItem {
  id: string;
  kind: string;
  group: AlertGroup;
  title: string;
  body: string;
  dueAt: string | null;
  due: AlertDue | null;
  regular: AlertRegular | null;
  /** The payment a check is about. */
  transactionId: string | null;
}

const GROUP: Record<string, AlertGroup> = { investment_due: "investments", due_soon: "dues", regular_spend: "regular" };
const ORDER: readonly AlertGroup[] = ["investments", "dues", "regular", "checks"];

function dueOf(db: SqlDb, a: Row, now: number): AlertDue | null {
  const e = recurringDetail(db, str(a["ref_id"]), now);
  if (!e || e.dueOn === null || e.daysUntil === null) return null;
  const last = e.payments.slice(0, 3).map((p) => p.amountPaise);
  const [low, high] = [Math.min(...last), Math.max(...last)];
  return {
    seriesId: e.id,
    name: e.name,
    kind: e.kind,
    amountPaise: e.amountPaise,
    dueOn: e.dueOn,
    daysUntil: e.daysUntil,
    leastPaise: leastToPay(db, e.dueOn, e.amountPaise),
    interval: e.interval,
    accountLast4: e.accountLast4,
    lastPaidOn: e.payments[0]?.day ?? null,
    lastPaidPaise: e.payments[0]?.amountPaise ?? null,
    range: last.length > 1 && high > low ? { lowPaise: low, highPaise: high } : null,
  };
}

function regularOf(db: SqlDb, a: Row, now: number): AlertRegular | null {
  const p = payloadOf(a);
  const id = str(a["ref_id"]);
  const h = findHabits(db, now, id)[0];
  if (!h) return null;
  const on = str(p["on"]);
  return {
    payeeId: id,
    name: h.name,
    category: h.category === null ? null : (db.all<{ name: string }>("SELECT name FROM categories WHERE id = ?", [h.category])[0]?.name ?? null),
    weekday: weekdayName(on),
    on,
    daysUntil: dayDiff(on, istDay(new Date(now).toISOString())),
    visits: h.visits,
    lowPaise: h.lowPaise,
    highPaise: h.highPaise,
    monthlyPaise: h.monthlyPaise,
    months: h.months,
    thisMonthPaise: h.thisMonthPaise,
    planPaise: habitChoice(db, id).planPaise ?? null,
  };
}

/** Every alert that is still true, in the order of the page: by group, the nearest day first, checks newest first. */
export function alertList(db: SqlDb, now: number): AlertItem[] {
  return openAlerts(db, now)
    .map((a): AlertItem => {
      const kind = alertKind(db, a);
      const group = GROUP[kind] ?? "checks";
      return {
        id: str(a["id"]),
        kind,
        group,
        ...alertText(db, a, now),
        dueAt: str(a["due_at"]) || null,
        due: group === "investments" || group === "dues" ? dueOf(db, a, now) : null,
        regular: group === "regular" ? regularOf(db, a, now) : null,
        transactionId: a["ref_table"] === "transactions" ? str(a["ref_id"]) : null,
      };
    })
    .filter((a) => a.group !== "regular" || a.regular !== null) // the habit has changed since
    .map((a, i) => ({ a, i, day: a.due?.dueOn ?? a.regular?.on ?? "" }))
    .sort((x, y) => ORDER.indexOf(x.a.group) - ORDER.indexOf(y.a.group) || (x.day < y.day ? -1 : x.day > y.day ? 1 : x.i - y.i))
    .map(({ a }) => a);
}

export interface PopupView {
  items: AlertItem[];
  /** What to remember as shown. A bill is shown again once it is late. */
  keys: string[];
  /** All investments in it together. */
  investPaise: number;
}

const popupKey = (a: AlertItem): string => (a.kind === "due_soon" ? `${a.id}@${(a.due?.daysUntil ?? 0) < 0 ? "late" : "day"}` : a.id);
const POPUP_LATE_DAYS = 7;
const inPopup = (a: AlertItem): boolean => {
  const left = a.due?.daysUntil ?? 0;
  return a.kind === "due_soon" ? a.due !== null && left <= 1 && left >= -POPUP_LATE_DAYS : (a.kind === "investment_due" || a.kind === "regular_spend") && left >= 0;
};

/** What the pop-up tells when the app opens: bills due today or tomorrow, or late, investments of the next 3 days and the
 * regular shops of tomorrow, each once.
 * `seen` holds the alerts this device has shown before. Kinds you switched off are left out. */
export function popupAlerts(db: SqlDb, now: number, seen: readonly string[]): PopupView {
  const muted = mutedKinds(db);
  const items = alertList(db, now).filter((a) => inPopup(a) && !muted.includes(a.kind) && !seen.includes(popupKey(a)) && a.dueAt !== null && Date.parse(a.dueAt) <= now);
  return { items, keys: items.map(popupKey), investPaise: items.reduce((sum, a) => sum + (a.group === "investments" ? num(a.due?.amountPaise) : 0), 0) };
}
