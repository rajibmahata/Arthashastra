import { EXPENSE_PURPOSES, sideOf, type Purpose } from "@arthashastra/core/src/agents/purposes";
import type { RegularShop } from "@arthashastra/core/src/agents/regular-shops";
import type { RecurringEntry } from "@arthashastra/core/src/views/index";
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

const PURPOSE_ICON: Record<string, IconName> = {
  home: "home",
  daily: "storefront",
  loans: "real_estate_agent",
  bills: "bolt",
  subscriptions: "subscriptions",
  insurance: "verified_user",
  school: "school",
  health: "ecg_heart",
  family: "person",
  other: "receipt_long",
};
export const purposeIcon = (purpose: Purpose): IconName => PURPOSE_ICON[purpose] ?? (purpose === "investment.ppf" || purpose === "investment.epf" ? "account_balance" : "savings");

/** The colours of the two sides. Words and an icon always go with them. */
export const SIDE = {
  expense: { title: "Recurring expenses", one: "Recurring expense", note: "Money that is spent", icon: "shopping_bag", tile: "brown" },
  investment: { title: "Recurring investments", one: "Recurring investment", note: "Money that is still yours", icon: "trending_up", tile: "success" },
} as const;
export const sideLook = (purpose: Purpose) => SIDE[sideOf(purpose)];

export const expenseChoices = (daily: boolean): { id: Purpose; label: string }[] => EXPENSE_PURPOSES.filter((p) => daily || p.id !== "daily").map((p) => ({ id: p.id, label: p.name }));

/** "Usually 4 times a month". */
export const shopWords = (s: Pick<RegularShop, "visits">): string => `Usually ${s.visits === 1 ? "once" : s.visits === 2 ? "twice" : `${s.visits} times`} a month`;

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
