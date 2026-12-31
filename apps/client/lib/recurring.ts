import type { GroupId, RecurringEntry } from "@arthashastra/core/src/views/index";
import type { IconName } from "../components/Icon";
import { formatDay, formatINR } from "./format";

/** What a repeating payment is, in words and as an icon. */
export const RECURRING_KIND: Record<string, { label: string; icon: IconName }> = {
  emi: { label: "EMI", icon: "real_estate_agent" },
  subscription: { label: "Subscription", icon: "subscriptions" },
  bill: { label: "Bill", icon: "bolt" },
  person: { label: "Rent, family or help", icon: "person" },
  sip: { label: "SIP", icon: "savings" },
  card: { label: "Card bill", icon: "credit_card" },
  income: { label: "Money in", icon: "payments" },
};
export const kindLook = (kind: string): { label: string; icon: IconName } => RECURRING_KIND[kind] ?? { label: "Repeating payment", icon: "event_repeat" };

export const GROUP_NAME: Record<GroupId, string> = {
  emis: "EMIs",
  bills: "Bills and utilities",
  subscriptions: "Subscriptions",
  people: "Rent, family and help",
  sips: "SIPs",
  cards: "Card bills",
  income: "Money coming in",
};

export const EVERY: Record<string, string> = { weekly: "Every week", monthly: "Every month", quarterly: "Every 3 months", halfyearly: "Every 6 months", yearly: "Every year" };

/** "5th", "22nd". */
export function dayOrdinal(n: number): string {
  const tail = n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${tail}`;
}

/** The line under an entry: when it comes and whether it is done for this month. */
export function entryWords(e: Pick<RecurringEntry, "interval" | "dueOn" | "daysUntil" | "lastPaidOn" | "paidThisMonth" | "kind">): string {
  const got = e.kind === "income" ? "Received" : "Paid";
  const every = EVERY[e.interval] ?? "Repeats";
  if (e.daysUntil !== null && e.daysUntil < 0) return `${every} · expected ${formatDay(e.dueOn!)}, not seen yet`;
  if (e.paidThisMonth) return `${every} · ${got.toLowerCase()} ${formatDay(e.lastPaidOn!)}${e.dueOn ? `, next ${formatDay(e.dueOn)}` : ""}`;
  return e.dueOn ? `${every} · next ${formatDay(e.dueOn)}` : `${every} · no due date yet`;
}

/** Card bills and season bills differ each time, so their figure is a guide. */
export const amountWords = (paise: number): string => (paise > 0 ? formatINR(paise) : "Amount not known");
