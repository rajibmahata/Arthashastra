/**
 * purposes: what a repeating payment is for, and whether it is spent or invested (CR-094, decision 032).
 *
 * The purpose comes from the category of the payments, so Recurring and Activity always agree. An entry without a labelled
 * payment (added by you or from the tracker) has the purpose of its kind. A payment the app could not label has none: it
 * is in neither total until you choose. Pure functions, no writes.
 */
import type { SqlDb } from "../db/types";
import { CARD_BILL_SPENT } from "../views/flow";
import { SYSTEM_CATEGORIES } from "./categories";

export const RECURRING_KINDS = ["emi", "subscription", "bill", "person", "sip", "card", "income"] as const;
export type RecurringKind = (typeof RECURRING_KINDS)[number];

/** An expense purpose, or the key of an investment category such as "investment.ppf". */
export type Purpose = string;
export type Side = "expense" | "investment";

interface ExpensePurpose {
  id: Purpose;
  name: string;
  /** The category its payments get when you choose it. */
  category: string;
  kind: RecurringKind;
}

/** In the order they are shown. */
export const EXPENSE_PURPOSES: readonly ExpensePurpose[] = [
  { id: "home", name: "Home and rent", category: "spending.rent_and_housing", kind: "bill" },
  { id: "daily", name: "Daily needs", category: "spending.groceries", kind: "bill" },
  { id: "loans", name: "Loans and EMIs", category: "emi.other_loan", kind: "emi" },
  { id: "bills", name: "Bills", category: "spending.bills_and_utilities", kind: "bill" },
  { id: "subscriptions", name: "Subscriptions", category: "spending.subscriptions", kind: "subscription" },
  { id: "insurance", name: "Insurance", category: "spending.insurance", kind: "bill" },
  { id: "school", name: "School and fees", category: "spending.education", kind: "bill" },
  { id: "health", name: "Health", category: "spending.health", kind: "bill" },
  { id: "family", name: "Family and help", category: "transfer_person.family", kind: "person" },
  { id: "other", name: "Other", category: "spending.other", kind: "bill" },
];
const EXPENSE = new Map(EXPENSE_PURPOSES.map((p) => [p.id, p]));

/** Shops with these categories are regular shops when you go every month. */
export const DAILY_CATEGORIES = ["cat:spending.groceries", "cat:spending.food_and_dining"] as const;

const CARD_BILL = "cat:own_move.credit_card_bill";
const BILLS = new Set(["bills_and_utilities", "rent_and_housing", "insurance", "tax", "education", "health"].map((k) => `cat:spending.${k}`));

/** What a label says a money-out payment is, or null when it has no telling label. */
export function kindOfLabel(flow: string, category: string): RecurringKind | null {
  if (category === CARD_BILL || category === CARD_BILL_SPENT) return "card";
  if (flow === "emi") return "emi";
  if (flow === "investment") return "sip";
  if (flow === "transfer_person") return "person";
  if (category === "cat:spending.subscriptions") return "subscription";
  return BILLS.has(category) ? "bill" : null;
}

const BY_CATEGORY: Record<string, Purpose> = {
  "spending.rent_and_housing": "home",
  "transfer_person.rent_to_landlord": "home",
  "spending.groceries": "daily",
  "spending.food_and_dining": "daily",
  "spending.bills_and_utilities": "bills",
  "spending.subscriptions": "subscriptions",
  "spending.insurance": "insurance",
  "spending.education": "school",
  "spending.health": "health",
};

export function purposeOfCategory(categoryId: string | null): Purpose | null {
  const key = (categoryId ?? "").replace(/^cat:/, "");
  const known = BY_CATEGORY[key];
  if (known) return known;
  const flow = key.split(".")[0];
  if (flow === "investment") return key === "investment" ? "investment.other_investment" : key;
  return flow === "emi" ? "loans" : flow === "transfer_person" ? "family" : flow === "spending" ? "other" : null;
}

const BY_KIND: Partial<Record<string, Purpose>> = { emi: "loans", subscription: "subscriptions", bill: "bills", person: "family", sip: "investment.mutual_funds" };
export const purposeOfKind = (kind: string): Purpose | null => BY_KIND[kind] ?? null;

export const sideOf = (purpose: Purpose): Side => (purpose.startsWith("investment.") ? "investment" : "expense");
export const kindOfPurpose = (purpose: Purpose): RecurringKind => (sideOf(purpose) === "investment" ? "sip" : (EXPENSE.get(purpose)?.kind ?? "bill"));
/** The category its payments get. */
export const categoryOfPurpose = (purpose: Purpose): string => (sideOf(purpose) === "investment" ? purpose : (EXPENSE.get(purpose)?.category ?? "spending.other"));

const PLACE = new Map(SYSTEM_CATEGORIES.map(([key], i) => [key, i]));
/** The investment categories in their usual order, then your own. */
export const investmentPurposes = (db: SqlDb): { id: Purpose; name: string }[] =>
  db
    .all<{ id: Purpose; name: string }>("SELECT key AS id, name FROM categories WHERE deleted = 0 AND level = 2 AND key LIKE 'investment.%' ORDER BY name, id")
    .sort((a, b) => (PLACE.get(a.id) ?? PLACE.size) - (PLACE.get(b.id) ?? PLACE.size));

export const isPurpose = (db: SqlDb, purpose: Purpose): boolean => EXPENSE.has(purpose) || investmentPurposes(db).some((p) => p.id === purpose);
export const purposeName = (db: SqlDb, purpose: Purpose): string =>
  EXPENSE.get(purpose)?.name ?? db.all<{ name: string }>("SELECT name FROM categories WHERE key = ? ORDER BY deleted LIMIT 1", [purpose])[0]?.name ?? "Other investment";
