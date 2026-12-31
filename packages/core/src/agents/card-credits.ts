/**
 * card-credits: money that arrives on a credit card is never income (CR-063).
 *
 * It is the payment of the bill (a move from your own bank account), or a shop giving money back (a refund). Without
 * this, "PAYMENT RECEIVED, THANK YOU" on a card statement counted as income of the month. Cashback keeps its own rule.
 * A message about "your credit card" that names no card the app knows is on no account; it is handled the same (CR-081).
 * Whether the bill counts as spending is decided later (card-bills.ts countBillsOnce). Your own label is never changed. A
 * payment you took out of a pair is still no income.
 */
import type { SqlDb } from "../db/types";
import type { SyncEngine } from "../sync/engine";
import { CARD_PAYMENT_RULE } from "./card-bills";
import { setLabel } from "./label";

export const CARD_REFUND_RULE = "refund.card_credit";

const BACK = /\b(refund(ed)?|reversal|reversed|rev|rvsl|cancell?ed|cancellation|returned?)\b/i;
const CASHBACK = /\bcash\s?back\b/i;
const PAID =
  /\b(payments?|paid|autopay|auto debit|thank you|received|bbps|billdesk|bill\s?pay|cred|neft|imps|rtgs|upi|nach|net\s?banking|(bank )?transfer|cheque)\b/i;

/** "Received towards your credit card", "credited to your HDFC Bank Credit Card XX1234". */
const TO_CARD = /\b(towards?|to|on|for|in|into) (your |the )?([a-z]+ ){0,4}(credit ?card|cc)\b/i;
/** Money lent or given by the card company is neither a payment of the bill nor a refund. */
const NOT_A_BILL = /\b(loan|encash\w*|reward|offer|voucher|limit (has been |is )?(increased|enhanced))\b/i;

export async function labelCardCredits(env: { db: SqlDb; engine: SyncEngine }): Promise<number> {
  const rows = env.db.all<{ id: string; name: string | null; mode: string | null; kind: string | null; body: string | null }>(
    `SELECT t.id, c.name, t.mode, a.kind,
            (SELECT m.body FROM transaction_sources s JOIN sms_source m ON m.source_hash = s.source_hash WHERE s.transaction_id = t.id AND s.deleted = 0 LIMIT 1) AS body
       FROM transactions t LEFT JOIN accounts a ON a.id = t.account_id AND a.deleted = 0
       LEFT JOIN counterparties c ON c.id = t.counterparty_id
      WHERE t.deleted = 0 AND t.direction = 'credit' AND t.category_id IS NULL AND t.status IN ('auto', 'needs_review') AND COALESCE(t.paired_with, '-') = '-'
        AND (a.kind = 'card' OR a.id IS NULL)`,
  );
  let n = 0;
  for (const r of rows) {
    const text = `${r.name ?? ""} ${r.body ?? ""}`;
    if (CASHBACK.test(text)) continue;
    if (r.kind === null && (!TO_CARD.test(r.body ?? "") || NOT_A_BILL.test(text))) continue;
    // A shop has a name; a bill payment has words about paying, a bank mode, or nothing at all.
    const payment = !BACK.test(text) && (PAID.test(r.name ?? "") || r.name === null || ["neft", "imps", "rtgs", "upi", "nach"].includes(r.mode ?? ""));
    if (payment) await setLabel(env, r.id, "own_move.credit_card_bill", CARD_PAYMENT_RULE, 0.95, "rule", "auto");
    else await setLabel(env, r.id, "refund.refund", CARD_REFUND_RULE, 0.85, "rule", "auto");
    n += 1;
  }
  return n;
}
