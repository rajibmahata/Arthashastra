import type { ActivityItem } from "@arthashastra/core/src/views/index";
import { formatDay } from "./format";

export interface ActivityDay {
  day: string;
  /** Money in minus expenses. Investments, lent money, moves between your own accounts and duplicates are neither.
   * Null when the day has nothing else. */
  netPaise: number | null;
  items: ActivityItem[];
}

/** Rows, newest first, in one group for each day. */
export function byDay(rows: readonly ActivityItem[]): ActivityDay[] {
  const days = new Map<string, ActivityDay>();
  for (const t of rows) {
    const d = days.get(t.day) ?? { day: t.day, netPaise: null, items: [] };
    d.items.push(t);
    if (!t.duplicate && t.list !== "own" && t.list !== "lent" && t.list !== "investments") d.netPaise = (d.netPaise ?? 0) + (t.list === "expenses" ? -t.amountPaise : t.amountPaise);
    days.set(t.day, d);
  }
  return [...days.values()];
}

/** "Today, 18 Dec", "Yesterday, 17 Dec", "14 Dec", and the year when it is not this one. */
export function dayName(day: string, today: string): string {
  const back = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86_400_000);
  const short = formatDay(day, day.slice(0, 4) !== today.slice(0, 4));
  return back === 0 ? `Today, ${short}` : back === 1 ? `Yesterday, ${short}` : short;
}
