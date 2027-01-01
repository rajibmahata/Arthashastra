import type { AlertDue, AlertItem, AlertRegular } from "@arthashastra/core/src/views/index";
import type { IconName } from "../components/Icon";
import { formatDay, formatINR, longDay } from "./format";
import { EVERY } from "./recurring";

/** "₹500 to ₹600", or "about ₹550" when it hardly changes. */
export const rangeWords = (low: number, high: number): string => (low === high ? `about ${formatINR(low)}` : `${formatINR(low)} to ${formatINR(high)}`);

const SHORT_DAY = (day: string): string => `${longDay(day).slice(0, 3)}, ${formatDay(day)}`;

/** "Tomorrow", "In 3 days", "Yesterday": short enough for a chip. */
export function dayChip(days: number): string {
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days > 1) return `In ${days} days`;
  return days === -1 ? "Yesterday" : `${-days} days ago`;
}

/** The line under the name: when, how often and from which account. */
export const dueLine = (d: AlertDue): string => [SHORT_DAY(d.dueOn), EVERY[d.interval] ?? "Repeats", ...(d.accountLast4 ? [`xx${d.accountLast4}`] : [])].join(" · ");

/** What the last payments were, in words. Null when there were none. */
export function lastLine(d: AlertDue): string | null {
  const least = d.leastPaise === null ? "" : ` The least to pay is ${formatINR(d.leastPaise)}.`;
  if (d.daysUntil < 0) return `The app has not seen this payment yet.${least}`;
  if (least) return least.trim();
  if (d.lastPaidOn === null || d.lastPaidPaise === null) return null;
  if (d.range) return `Usually ${rangeWords(d.range.lowPaise, d.range.highPaise)}. Last time ${formatINR(d.lastPaidPaise)} on ${formatDay(d.lastPaidOn)}.`;
  return `Last time ${formatINR(d.lastPaidPaise)} on ${formatDay(d.lastPaidOn)}.`;
}

/** "You paid here on 7 of the last 8 Sundays." */
export const visitLine = (r: AlertRegular): string => `You paid here on ${r.visits} of the last 8 ${r.weekday}s.`;

/** What a month costs, next to your own plan when there is one. Only facts: it never says what to do. */
export function planLine(r: AlertRegular): string {
  if (r.planPaise === null) return `${formatINR(r.thisMonthPaise)} so far this month`;
  return `${formatINR(r.thisMonthPaise)} so far this month. Your plan is ${formatINR(r.planPaise)}`;
}

/** What goes out in the next 7 days, split into what you keep and what you pay. */
export function weekTotals(items: readonly AlertItem[]): { investPaise: number; payPaise: number } {
  const sum = (group: AlertItem["group"]): number => items.reduce((a, i) => a + (i.group === group && i.due && i.due.daysUntil >= 0 ? i.due.amountPaise : 0), 0);
  return { investPaise: sum("investments"), payPaise: sum("dues") };
}

export const CHECK_ICON: Record<string, IconName> = {
  low_balance: "account_balance_wallet",
  price_change: "trending_up",
  unusual_spend: "warning",
  balance_gap: "receipt_long",
  emi_mismatch: "real_estate_agent",
  salary_missing: "payments",
  sip_unconfirmed: "savings",
};
