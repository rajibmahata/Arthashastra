/**
 * Reads what a bank says about a bill that is still to be paid: how much, and by when (CR-099, decision 035).
 * A pure function on the phone. Such a message moves no money, so it is never a payment (parse.ts sets it aside).
 * Only credit card bills and loan EMIs. An autopay of a shop on the card is not a bill of the card.
 */
import { datesIn, istIso, paise, parseSms } from "./parse";

export interface BillText {
  kind: "card" | "emi";
  /** The last digits of the card, or of the account the EMI is taken from. */
  last4: string | null;
  totalPaise: number;
  /** The least to pay, when the message names it. */
  minPaise: number | null;
  /** YYYY-MM-DD */
  dueOn: string;
}

const MONEY = /(?:\b(?:rs|inr)(?![a-z])[.:]?|₹)\s*([\d,]*\d(?:\.\d{1,2})?)/gi;
const MIN_BEFORE = /\bmin(?:imum)?\b[^\d₹]{0,24}$/i;
const LIMIT_BEFORE = /\b(?:limit|lmt|bal|balance|late|fee|charges?|penalty|cashback|save|reward)\b[^\d₹]{0,16}$/i;
const TOTAL_BEFORE = /\b(?:total|bill|statement|outstanding|emi|instal+ment)\b[^\d₹]{0,24}$/i;
const DATE_BEFORE = /\b(?:due(?:\s+(?:date|on|by))?|by|before|until|till)\b[\s:.-]*(?:is\s+|on\s+)?$/i;

const CARD = /\bcard\b[^\n\d]{0,24}?(?:\d{2,6})?[x*.\s-]*(\d{4})(?!\d)/i;
const ACCOUNT = /\b(?:a\/?c|acct|account|loan)\b[^\n\d]{0,16}?[x*.]+(\d{3,4})(?!\d)/i;
const STATEMENT = /\b(?:statement|total\s+(?:amount\s+|amt\.?\s+)?(?:due|outstanding)|min(?:imum)?\.?\s+(?:amount\s+|amt\.?\s+)?due)\b/i;
const CARD_BILL = /\b(?:bill|dues?|payment)\b/i;
const AUTOPAY = /\b(?:e-?mandate|mandate|autopay|auto[\s-]*debit(?:ed)?|standing\s+instruction|si\s+registered)\b/i;
const EMI = /\b(?:emi|loan\s+instal+ment|instal+ment)\b/i;

const MAX_PAISE = 10 ** 11; // Rs 100 crore: more is not a bill
/** A due date lies this close to the message. */
const LATE_DAYS = 5;
const AHEAD_DAYS = 60;

export function readBill(body: string, receivedAt: string): BillText | null {
  const read = parseSms(body, receivedAt);
  if (read.status !== "ignored" || read.reason !== "upcoming") return null;
  const statement = STATEMENT.test(body);
  const card = CARD.exec(body);
  const kind = card && (statement || (CARD_BILL.test(body) && !AUTOPAY.test(body))) ? "card" : EMI.test(body) ? "emi" : null;
  if (kind === null) return null;

  const told = Math.floor(Date.parse(`${istIso(Date.parse(receivedAt)).slice(0, 10)}T00:00:00Z`) / 86_400_000);
  const due = datesIn(body).find((d) => d.day >= told - LATE_DAYS && d.day <= told + AHEAD_DAYS && DATE_BEFORE.test(body.slice(Math.max(0, d.at - 24), d.at)));
  if (!due) return null;

  let total: number | null = null;
  let first: number | null = null;
  let min: number | null = null;
  for (const m of body.matchAll(MONEY)) {
    const before = body.slice(Math.max(0, m.index - 32), m.index);
    const value = paise(m[1]!);
    if (value <= 0 || value > MAX_PAISE) continue;
    if (MIN_BEFORE.test(before)) min ??= value;
    else if (LIMIT_BEFORE.test(before)) continue;
    else if (TOTAL_BEFORE.test(before)) total ??= value;
    else first ??= value;
  }
  const amount = total ?? first ?? min;
  if (amount === null) return null;
  return {
    kind,
    last4: (kind === "card" ? card![1]! : (ACCOUNT.exec(body)?.[1] ?? null))?.slice(-4) ?? null,
    totalPaise: amount,
    minPaise: min !== null && min < amount ? min : null,
    dueOn: new Date(due.day * 86_400_000).toISOString().slice(0, 10),
  };
}
