import { EXPENSE_PURPOSES, sideOf, type Purpose } from "@arthashastra/core/src/agents/purposes";
import type { RegularShop } from "@arthashastra/core/src/agents/regular-shops";
import type { MonthLine, RecurringEntry } from "@arthashastra/core/src/views/index";
import type { IconName } from "../components/Icon";
import { dueWords, formatDay, formatINR, monthOnly } from "./format";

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
  expense: { title: "Expenses", one: "Recurring expense", icon: "shopping_bag", tile: "brown" },
  investment: { title: "Investments", one: "Recurring investment", icon: "trending_up", tile: "success" },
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

export type StateTone = "late" | "soon" | "paid" | "plain";
export interface LineWords {
  /** What it is for, and its last payment. */
  sub: string;
  /** The words under the amount. */
  state: string;
  tone: StateTone;
  /** The amount on the row: what is expected, or what was paid. */
  paise: number;
}

const change = (paise: number | null, before: string): string => (paise === null ? `Not in ${monthOnly(before)}` : paise === 0 ? `Same as ${monthOnly(before)}` : `${formatINR(Math.abs(paise), { compact: true })} ${paise > 0 ? "more" : "less"}`);

/** One row of a month (CR-096). `before` is the month to compare with, or null when the app has nothing from then. */
export function lineWords(l: Pick<MonthLine, "purposeName" | "state" | "paidPaise" | "toComePaise" | "times" | "last" | "daysUntil" | "dueOn" | "usualPaise" | "changePaise">, current: boolean, before: string | null): LineWords {
  const last = l.last ? `last ${l.last.paise > 0 ? `${formatINR(l.last.paise, { compact: true })} on ` : ""}${formatDay(l.last.day).replace(" ", "\u00a0")}` : "no payment yet";
  if (l.state === "late") return { sub: `${l.purposeName} · ${last}`, state: "Not seen yet", tone: "late", paise: l.toComePaise };
  if (l.state === "due") return { sub: `${l.purposeName} · ${last}`, state: l.daysUntil === null ? "No due date yet" : l.daysUntil > 1 ? `In ${l.daysUntil} days` : dueWords(l.daysUntil), tone: l.daysUntil === null ? "plain" : "soon", paise: l.toComePaise };
  if (l.state === "shop") return { sub: `${l.purposeName} · ${last}`, state: `of about ${formatINR(l.usualPaise ?? 0, { compact: true })}`, tone: "plain", paise: l.paidPaise };
  const day = l.last ? formatDay(l.last.day) : "";
  const when = l.times > 1 ? `${l.times} times, last ${day}` : current ? `paid ${day}` : day;
  return { sub: `${l.purposeName} · ${when}`, state: current ? "Paid" : before === null ? "" : change(l.changePaise, before), tone: current ? "paid" : "plain", paise: l.paidPaise };
}

/** "₹420 more than October". */
export const monthChange = (total: number, beforePaise: number, before: string): string =>
  total === beforePaise ? `The same as ${monthOnly(before)}` : `${formatINR(Math.abs(total - beforePaise), { compact: true })} ${total > beforePaise ? "more" : "less"} than ${monthOnly(before)}`;
