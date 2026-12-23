import type { ActivityItem } from "@arthashastra/core/src/views/index";
import { formatDay } from "./format";

export interface ActivityDay {
  day: string;
  /** Money in minus money out. Moves between your own accounts are neither. */
  netPaise: number;
  items: ActivityItem[];
}

/** Rows, newest first, in one group for each day. */
export function byDay(rows: readonly ActivityItem[]): ActivityDay[] {
  const days = new Map<string, ActivityDay>();
  for (const t of rows) {
    const d = days.get(t.day) ?? { day: t.day, netPaise: 0, items: [] };
    d.items.push(t);
    if (t.flow !== "own_move") d.netPaise += t.direction === "credit" ? t.amountPaise : -t.amountPaise;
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
