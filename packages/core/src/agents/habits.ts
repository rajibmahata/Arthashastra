/**
 * habits: shops you pay on the same day of most weeks, such as chicken every Sunday (CR-093, decision 031).
 *
 * They are not commitments (recurring.ts leaves food, groceries and shopping out), so they have no due date and are in no
 * total. They only give a friendly note: when you usually go, what it usually costs and what it adds up to. The words
 * never say to stop. Reads only; what you set for a shop is a settings row regular:<payee id>, synced like the rest.
 */
import type { SqlDb } from "../db/types";
import type { SyncEngine } from "../sync/engine";
import { CARD_BILL_SPENT, EXPENSE } from "../views/flow";
import { isNamelessAutopay } from "./autopay-key";
import { addDays, addMonths, dayDiff, median, toMs } from "./days";
import { istDay } from "./ledger";

/** Looked at: the last 8 of that weekday. Paid on at least 5 of them, and on one of the last 2. */
export const HABIT_WEEKS = 8;
export const HABIT_MIN_VISITS = 5;
/** That weekday holds at least this share of all visits, or it is a shop for any day. */
const HABIT_SHARE = 0.6;
const MONTHS_BACK = 3;

const LEFT_OUT = [CARD_BILL_SPENT, "cat:transfer_person.family", "cat:transfer_person.rent_to_landlord", ...["cash", "subscriptions", "bills_and_utilities", "rent_and_housing", "insurance", "tax", "education", "travel"].map((k) => `cat:spending.${k}`)];

export interface MonthCost {
  /** "2026-11" */
  month: string;
  paise: number;
}

export interface Habit {
  payeeId: string;
  name: string;
  category: string | null;
  /** 0 is Sunday. */
  weekday: number;
  /** How many of the last 8 such weekdays had a payment. */
  visits: number;
  /** The next such day, today included when nothing is paid yet. */
  nextOn: string;
  /** What most visits cost. */
  lowPaise: number;
  highPaise: number;
  /** The last full months since the first payment, oldest first. Empty for a new shop. */
  months: MonthCost[];
  /** The average of those months, or the usual visit over a month of weeks. */
  monthlyPaise: number;
  thisMonthPaise: number;
}

export interface HabitChoice {
  /** You asked for no more notes about this shop. */
  off?: boolean;
  /** What you would like a month here to cost. Only shown next to what you paid. */
  planPaise?: number;
}

const weekdayOf = (day: string): number => new Date(toMs(day)).getUTCDay();
const TEN_RUPEES = 1000;
const toTen = (paise: number): number => (paise < 10 * TEN_RUPEES ? Math.round(paise) : Math.round(paise / TEN_RUPEES) * TEN_RUPEES);

/** What most of the amounts lie between: without the smallest and the largest, in round tens. */
export function usualRange(amounts: readonly number[]): { lowPaise: number; highPaise: number } {
  const sorted = [...amounts].sort((a, b) => a - b);
  const cut = sorted.length < 4 ? 0 : Math.max(1, Math.floor(sorted.length / 8));
  return { lowPaise: toTen(sorted[cut] ?? 0), highPaise: toTen(sorted[sorted.length - 1 - cut] ?? 0) };
}

interface Visit {
  day: string;
  paise: number;
}

function habitOf(visits: Visit[], today: string): Omit<Habit, "payeeId" | "name" | "category"> | null {
  const byDay = new Map<string, number>();
  for (const v of visits) byDay.set(v.day, (byDay.get(v.day) ?? 0) + v.paise);
  const from = addDays(today, -7 * HABIT_WEEKS);
  const recent = [...byDay.keys()].filter((d) => d > from && d <= today);
  if (recent.length < HABIT_MIN_VISITS) return null;
  const count = new Array<number>(7).fill(0);
  for (const d of recent) count[weekdayOf(d)]! += 1;
  const most = Math.max(...count);
  if (most < HABIT_MIN_VISITS || most / recent.length < HABIT_SHARE) return null;
  const weekday = count.indexOf(most);
  const last = recent.filter((d) => weekdayOf(d) === weekday).sort().pop()!;
  if (dayDiff(today, last) > 14) return null;
  const ahead = (weekday - weekdayOf(today) + 7) % 7;
  const nextOn = addDays(today, ahead === 0 && byDay.has(today) ? 7 : ahead);
  const amounts = recent.filter((d) => weekdayOf(d) === weekday).map((d) => byDay.get(d)!);
  const first = [...byDay.keys()].sort()[0]!;
  const sumOf = (month: string): number => visits.filter((v) => v.day.slice(0, 7) === month).reduce((a, v) => a + v.paise, 0);
  const thisMonth = today.slice(0, 7);
  const months: MonthCost[] = [];
  for (let back = MONTHS_BACK; back >= 1; back--) {
    const month = addMonths(`${thisMonth}-01`, -back).slice(0, 7);
    // A month counts when it was seen from its first week, or the average would be too low.
    if (first <= `${month}-07`) months.push({ month, paise: sumOf(month) });
  }
  return {
    weekday,
    visits: most,
    nextOn,
    ...usualRange(amounts),
    months,
    monthlyPaise: toTen(months.length > 0 ? months.reduce((a, m) => a + m.paise, 0) / months.length : (median(amounts) * 52) / 12),
    thisMonthPaise: sumOf(thisMonth),
  };
}

/** The shops you pay on the same day of most weeks. Payments that are in Recurring are left out: they have their own alert. */
export function findHabits(db: SqlDb, now: number, only?: string): Habit[] {
  const today = istDay(new Date(now).toISOString());
  const from = `${addMonths(`${today.slice(0, 7)}-01`, -MONTHS_BACK)}T00:00:00+05:30`;
  const rows = db.all<{ payee: string; name: string; alias: string | null; normalized: string; occurred_at: string; amount_paise: number; category_id: string | null; recurring_id: string | null }>(
    `SELECT t.counterparty_id AS payee, c.name, c.alias, c.normalized, t.occurred_at, t.amount_paise, t.category_id, t.recurring_id
       FROM transactions t JOIN counterparties c ON c.id = t.counterparty_id
      WHERE ${EXPENSE} AND t.direction = 'debit' AND COALESCE(t.flow_type, '') != 'emi' AND t.source != 'move_fee'
        AND COALESCE(t.category_id, '') NOT IN (${LEFT_OUT.map((c) => `'${c}'`).join(", ")})
        AND datetime(t.occurred_at) >= datetime(?) ${only === undefined ? "" : "AND t.counterparty_id = ?"}
      ORDER BY datetime(t.occurred_at), t.id`,
    only === undefined ? [from] : [from, only],
  );
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    if (isNamelessAutopay(r.normalized)) continue;
    const g = groups.get(r.payee);
    if (g) g.push(r);
    else groups.set(r.payee, [r]);
  }
  const out: Habit[] = [];
  for (const [payeeId, list] of groups) {
    const last = list[list.length - 1]!;
    if (last.recurring_id !== null) continue;
    const habit = habitOf(list.map((r) => ({ day: istDay(r.occurred_at), paise: r.amount_paise })).filter((v) => v.day <= today), today);
    if (habit) out.push({ payeeId, name: last.alias || last.name, category: last.category_id, ...habit });
  }
  return out.sort((a, b) => (a.nextOn < b.nextOn ? -1 : a.nextOn > b.nextOn ? 1 : b.monthlyPaise - a.monthlyPaise || (a.payeeId < b.payeeId ? -1 : 1)));
}

const CHOICE = "regular:";

export function habitChoice(db: SqlDb, payeeId: string): HabitChoice {
  const row = db.all<{ value: string }>("SELECT value FROM settings WHERE deleted = 0 AND id = ?", [CHOICE + payeeId])[0];
  try {
    const v = JSON.parse(row?.value ?? "{}") as unknown;
    return typeof v === "object" && v !== null ? (v as HabitChoice) : {};
  } catch {
    return {};
  }
}

/** Keep what you want for a shop. null takes a plan away. */
export async function setHabitChoice(env: { db: SqlDb; engine: SyncEngine }, payeeId: string, change: { off?: boolean; planPaise?: number | null }): Promise<void> {
  const next = habitChoice(env.db, payeeId);
  if (change.off !== undefined) next.off = change.off;
  if (change.planPaise === null) delete next.planPaise;
  else if (change.planPaise !== undefined) {
    if (!Number.isSafeInteger(change.planPaise) || change.planPaise <= 0) throw new Error("Enter an amount above zero");
    next.planPaise = change.planPaise;
  }
  await env.engine.upsert("settings", { id: CHOICE + payeeId, key: CHOICE + payeeId, value: JSON.stringify(next) });
}

/** Shops you switched the notes off for, to switch them on again. */
export function quietHabits(db: SqlDb): { payeeId: string; name: string }[] {
  return db
    .all<{ id: string; value: string }>("SELECT id, value FROM settings WHERE deleted = 0 AND id LIKE 'regular:%' ORDER BY id")
    .map((r) => r.id.slice(CHOICE.length))
    .filter((id) => habitChoice(db, id).off === true)
    .map((id) => {
      const c = db.all<{ name: string; alias: string | null }>("SELECT name, alias FROM counterparties WHERE id = ?", [id])[0];
      return { payeeId: id, name: c?.alias || c?.name || "A shop" };
    });
}
