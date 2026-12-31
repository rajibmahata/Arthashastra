/**
 * autopay-key: who a payment goes to, for rules and for the memory (CR-087, decision 026).
 *
 * SBI and others write "a debit by NACH of Rs ..." and name no one, so the reader calls the payee "NACH debit". A mutual
 * fund, a loan EMI and a premium all arrive with that one name: a label for the name would spread to all of them. Such
 * a debit is known by its account and its exact amount instead. Only a keyed hash of this text leaves the phone.
 */
/** The normalised payee the reader gives to an automatic debit without a name (sms/parse.ts). */
export const NAMELESS_AUTOPAY = "NACH DEBIT";

export const isNamelessAutopay = (normalized: string): boolean => normalized === NAMELESS_AUTOPAY;

/** The payee, or for an automatic debit without a name the account and the amount. */
export function payeeKey(normalized: string, accountId: unknown, amountPaise: unknown): string {
  if (!isNamelessAutopay(normalized)) return normalized;
  return `${NAMELESS_AUTOPAY}|${typeof accountId === "string" ? accountId : "?"}|${Number(amountPaise)}`;
}
