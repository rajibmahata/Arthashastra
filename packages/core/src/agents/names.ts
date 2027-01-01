/** Names that banks print instead of a person or a shop (CR-092). Names are in upper case, as in counterparties.normalized. */

/** Words that say how the money moved or which bank holds it, not who got it. A name made only of these names nobody. */
const NEUTRAL = new Set("TRANSFER TRF TFR NEFT IMPS RTGS UPI INB MOB NETBANKING A C AC ACC ACCT ACCOUNT SAVINGS SB CURRENT BANK FUND FUNDS TO FROM BY THE OF OTHER LTD LIMITED INDIA STATE MAHINDRA FIRST IN".split(" "));

/** "IMPS transfer", "NEFT transfer", or no name at all. `also` holds the first words of your own banks. */
export const namesNobody = (name: string | null, also: readonly string[] = []): boolean =>
  name === null || name.toUpperCase().split(/[^A-Z]+/).every((w) => w === "" || NEUTRAL.has(w) || also.includes(w));

/** The last digits in "Account ending 5678": the bank told only the account the money went to. Null for any other name. */
export const accountTail = (name: string | null): string | null => /^ACCOUNT ENDING (\d{3,4})$/i.exec(name ?? "")?.[1] ?? null;

/** A UPI ID, such as name@bank. */
export const isHandle = (name: string | null): boolean => /^[\w.-]{2,}@[\w.-]{2,}$/.test(name ?? "");
