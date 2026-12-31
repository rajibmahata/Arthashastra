/**
 * liabilities: a credit card and a loan are money you owe, never something you own (CR-082).
 *
 * A tracker can hold a row such as "HDFC Credit Card" or "Car loan". Rows read before the app knew better are kept as other
 * assets; they are told apart by their words here, so they count as owed without a new import. Money you lent is yours.
 */
import type { SqlDb } from "../db/types";
import type { SyncEngine } from "../sync/engine";

const CARD = /\bcredit ?cards?\b|\bcards? (dues?|outstanding|bills?|balance)\b/i;
const LOAN = /\b(loans?|mortgage|overdraft|borrow(ed|ing))\b/i;
const LENT = /\bloans? (given|to)\b|\blent\b/i;

/** A tracker row that is money you owe, by its name. Only a row of no known kind: "Loan fund" of kind PPF is a PPF. */
export const owedNotOwned = (kind: string, name: string): boolean => (kind === "other" || kind === "loan") && !LENT.test(name) && (CARD.test(name) || LOAN.test(name));

export interface LoanOwed {
  id: string;
  name: string;
  kind: "loan" | "card";
  owedPaise: number;
}

/** Loans, and card dues from a tracker. Dues of a card that is in the app are left out: the card shows them itself. */
export function loansOwed(db: SqlDb): LoanOwed[] {
  const cards = db.all<{ institution: string; last4: string | null }>("SELECT institution, last4 FROM accounts WHERE deleted = 0 AND is_own = 1 AND kind = 'card'");
  const shown = (name: string): boolean => {
    const words = name.toUpperCase().split(/[^A-Z0-9]+/);
    const digits = words.map((w) => /(\d{4})$/.exec(w)?.[1]).filter((d) => d !== undefined);
    return cards.some((c) => (digits.length > 0 && c.last4 !== null ? digits.includes(c.last4) : words.includes(c.institution.toUpperCase().split(/\s+/)[0] ?? "-")));
  };
  const rows = [
    ...db.all<{ id: string; name: string; n: number }>("SELECT id, lender AS name, abs(principal_paise) AS n FROM loans WHERE deleted = 0 AND principal_paise IS NOT NULL"),
    ...db
      .all<{ id: string; kind: string; name: string; n: number }>("SELECT id, kind, name, abs(value_paise) AS n FROM other_assets WHERE deleted = 0 AND value_paise IS NOT NULL")
      .filter((r) => owedNotOwned(r.kind, r.name)),
  ];
  return rows
    .map((r) => ({ id: r.id, name: r.name, kind: CARD.test(r.name) ? ("card" as const) : ("loan" as const), owedPaise: r.n }))
    .filter((r) => r.kind === "loan" || !shown(r.name))
    .sort((a, b) => b.owedPaise - a.owedPaise || (a.id < b.id ? -1 : 1));
}

const CARD_ACCOUNT = /\bcredit ?card\b|^SBI Card$/i;
/** Is this the name of a card company or a credit card, not of a bank account? */
export const isCardName = (name: string | null): boolean => name !== null && CARD_ACCOUNT.test(name.trim());

/** A credit card added as a bank account counts its limit or its bill as money you have. It is a card. */
export async function fixCardAccounts(env: { db: SqlDb; engine: SyncEngine }): Promise<number> {
  const wrong = env.db
    .all<{ id: string; institution: string; display_name: string | null }>("SELECT id, institution, display_name FROM accounts WHERE deleted = 0 AND kind = 'bank'")
    .filter((a) => isCardName(a.institution) || isCardName(a.display_name));
  for (const a of wrong) await env.engine.upsert("accounts", { id: a.id, kind: "card" });
  return wrong.length;
}
