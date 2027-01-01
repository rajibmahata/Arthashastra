import type { MonthBill } from "@arthashastra/core/src/views/index";
import { dueWords, formatDay, formatINR } from "./format";

/** "I paid this" is offered on the list from this many days before the due date. */
const PAY_EARLY_DAYS = 3;
export const canPay = (b: MonthBill): boolean => b.state === "late" || (b.state === "due" && b.daysUntil !== null && b.daysUntil <= PAY_EARLY_DAYS);

/** The line under a bill. */
export function billWords(b: MonthBill): string {
  if (b.state === "paid") return b.paidOn ? `Paid ${formatDay(b.paidOn)}` : "Paid";
  if (b.state === "skipped") return "Not this time";
  if (b.dueOn === null || b.daysUntil === null) return "No due date yet";
  const least = b.leastPaise === null ? "" : ` · at least ${formatINR(b.leastPaise)}`;
  return `${b.daysUntil > 3 ? `Due ${formatDay(b.dueOn)}` : dueWords(b.daysUntil)}${least}`;
}

/** "3" and "31" but not "0", "32" or "3rd". */
export function dayOfMonth(text: string): number | null {
  const n = Number(text.trim());
  return /^\d{1,2}$/.test(text.trim()) && n >= 1 && n <= 31 ? n : null;
}
