// Small sums for the Home dashboard (CR-042). Money in, money out: integer paise only.
import { percent } from "./format";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_MS = 86_400_000;

const utc = (day: string): number => Date.parse(`${day}T00:00:00Z`);
const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

export interface MonthPace {
  daysInMonth: number;
  /** Days still to come in the month, today included. 0 for a past month. */
  daysLeft: number;
  monthGonePct: number;
  /** Spent as a share of income; null without income. Can pass 100. */
  budgetUsedPct: number | null;
  /** What is left shared over the days to come, in whole rupees (as paise); null when nothing is left or the month is over. */
  perDayPaise: number | null;
}

/** How far through the month and the income you are. `today` is the IST day, "YYYY-MM-DD". */
export function monthPace({ month, today, incomePaise, spentPaise }: { month: string; today: string; incomePaise: number; spentPaise: number }): MonthPace {
  if (!Number.isInteger(incomePaise) || !Number.isInteger(spentPaise)) throw new RangeError("money must be integer paise");
  const [y, m] = month.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(y!, m!, 0)).getUTCDate();
  const thisMonth = today.slice(0, 7) === month;
  const past = today.slice(0, 7) > month;
  const dayOfMonth = thisMonth ? Number(today.slice(8, 10)) : past ? daysInMonth : 0;
  const daysLeft = thisMonth ? daysInMonth - dayOfMonth + 1 : past ? 0 : daysInMonth;
  const left = incomePaise - spentPaise;
  return {
    daysInMonth,
    daysLeft,
    monthGonePct: percent(dayOfMonth, daysInMonth),
    budgetUsedPct: incomePaise > 0 ? percent(spentPaise, incomePaise) : null,
    perDayPaise: incomePaise > 0 && left > 0 && daysLeft > 0 ? Math.floor(left / daysLeft / 100) * 100 : null,
  };
}

export interface WeekDay {
  day: string;
  weekday: string;
  dayOfMonth: number;
  dueCount: number;
  isToday: boolean;
}

/** Today and the 6 days after it, with how many payments fall due on each. Overdue ones count on today. */
export function weekAhead(today: string, dueDays: string[]): WeekDay[] {
  const start = utc(today);
  return Array.from({ length: 7 }, (_, i) => {
    const ms = start + i * DAY_MS;
    const day = dayOf(ms);
    const dueCount = dueDays.filter((d) => d === day || (i === 0 && d < today)).length;
    return { day, weekday: WEEKDAYS[new Date(ms).getUTCDay()]!, dayOfMonth: new Date(ms).getUTCDate(), dueCount, isToday: i === 0 };
  });
}

/** Share of income kept this month, and the change in points from last month. */
export function savingsChange(now: { incomePaise: number; leftPaise: number }, before: { incomePaise: number; leftPaise: number } | null): { savedPct: number | null; changePoints: number | null } {
  if (now.incomePaise <= 0 || now.leftPaise <= 0) return { savedPct: null, changePoints: null };
  const savedPct = percent(now.leftPaise, now.incomePaise);
  const prev = before && before.incomePaise > 0 ? percent(Math.max(0, before.leftPaise), before.incomePaise) : null;
  return { savedPct, changePoints: prev === null ? null : savedPct - prev };
}
