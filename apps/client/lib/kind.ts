import type { ListName } from "@arthashastra/core/src/views/flow";
import type { IconName } from "../components/Icon";
import type { Kind } from "@arthashastra/core/src/agents/kind";
import { formatINR } from "./format";

/** How each kind of payment looks (CR-060): only an expense has a minus. Whole class names, so the Tailwind scan sees them. */
export interface KindLook {
  name: string;
  /** What it means, in plain words. */
  words: string;
  sign: "minus" | "plus" | "none";
  /** Drawn before the amount when the kind has no plus or minus. */
  icon?: IconName;
  tone: "on-surface" | "success" | "tertiary" | "on-surface-variant";
  className: string;
}

export const KINDS: Record<ListName, KindLook> = {
  expenses: { name: "Expense", words: "Money you spent", sign: "minus", tone: "on-surface", className: "text-on-surface" },
  investments: { name: "Invested", words: "Still yours, now in an investment", sign: "none", icon: "arrow_outward", tone: "tertiary", className: "text-tertiary" },
  own: { name: "Own account", words: "Moved between your accounts. Not spent and not income", sign: "none", icon: "swap_horiz", tone: "on-surface-variant", className: "text-on-surface-variant" },
  lent: { name: "Lent", words: "Money you lent, or lent money that came back. Not spent and not income", sign: "none", icon: "person", tone: "on-surface-variant", className: "text-on-surface-variant" },
  income: { name: "Income", words: "Money that came in", sign: "plus", tone: "success", className: "text-success" },
  refund: { name: "Refund", words: "Money that came back. Not counted as income", sign: "plus", tone: "success", className: "text-success" },
};

/** The choices under "What is this payment?": the lists, and the bill of a credit card (CR-081). */
export const CHOICES: Record<Kind, Pick<KindLook, "name" | "sign" | "icon">> = { ...KINDS, bill: { name: "Credit card bill", sign: "none", icon: "credit_card" } };

/** What a card bill does to the totals, in plain words. */
export const billWords = (list: ListName, there = false): string =>
  there ? "A credit card bill. Counted as spent once, on the payment from your bank" : list === "expenses" ? "A credit card bill, counted as spent" : "A credit card bill. Not counted as spent, because the purchases on the card are. It is never income";

export function amountOf(list: ListName, paise: number): string {
  const { sign } = KINDS[list];
  return sign === "none" ? formatINR(paise) : formatINR(sign === "minus" ? -paise : paise, { signed: true });
}
