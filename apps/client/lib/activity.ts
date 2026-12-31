import type { ActivityItem } from "@arthashastra/core/src/views/index";
import { formatDay } from "./format";

export const SOURCE_NAME: Record<string, string> = { sms: "bank message", statement: "statement", manual: "added by you", excel: "Excel tracker" };

export interface ActivityDay {
  day: string;
  /** Set for the group of payments moved into the month shown: the month they came from. */
  movedFrom: string | null;
  /** Money in minus expenses. Investments, lent money, moves between your own accounts, duplicates and what is not a payment are neither.
   * Null when the day has nothing else. */
  netPaise: number | null;
  items: ActivityItem[];
}

/** Is this row shown in `month` only as a trace, because it counts in another one? */
export const movedAway = (t: ActivityItem, month: string | undefined): boolean => month !== undefined && t.countsIn !== null && t.countsIn !== month;

/** Rows, newest first, in one group for each day. In the list of one month, the payments moved into it are a group of
 * their own at the top, and those moved out of it are shown but not added up. */
export function byDay(rows: readonly ActivityItem[], month?: string): ActivityDay[] {
  const days = new Map<string, ActivityDay>();
  for (const t of rows) {
    const movedFrom = month !== undefined && t.countsIn === month ? t.day.slice(0, 7) : null;
    const key = movedFrom ? "moved" : t.day;
    const d = days.get(key) ?? { day: t.day, movedFrom, netPaise: null, items: [] };
    d.items.push(t);
    if (!t.duplicate && !t.notPayment && !movedAway(t, month) && t.list !== "own" && t.list !== "lent" && t.list !== "investments") d.netPaise = (d.netPaise ?? 0) + (t.list === "expenses" ? -t.amountPaise : t.amountPaise);
    days.set(key, d);
  }
  return [...days.values()].sort((a, b) => Number(b.movedFrom !== null) - Number(a.movedFrom !== null));
}

/** "Today, 18 Dec", "Yesterday, 17 Dec", "14 Dec", and the year when it is not this one. */
export function dayName(day: string, today: string): string {
  const back = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86_400_000);
  const short = formatDay(day, day.slice(0, 4) !== today.slice(0, 4));
  return back === 0 ? `Today, ${short}` : back === 1 ? `Yesterday, ${short}` : short;
}
