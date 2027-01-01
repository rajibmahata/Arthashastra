/**
 * Turns one bank SMS body into transaction fields, on the phone. A port of services/arthashastra/parsers/sms/parse.py.
 * Pure functions: nothing is stored, sent or logged. The message text never leaves the phone.
 *
 * The Python reader stays the reference. fixtures/sms-parse-parity.json holds what it reads for every test message,
 * and test/sms-parse.test.ts requires this port to read the same. Change a pattern in one place and the other fails
 * until both agree. Unknown wording gives "failed", never an error.
 */
import { extractCodes, modeFor } from "./codes";

export interface ParsedSms {
  amount_paise: number;
  direction: "debit" | "credit";
  mode: string;
  account_last4: string | null;
  account_kind: "bank" | "card";
  counterparty_raw: string | null;
  ref_no: string | null;
  balance_after_paise: number | null;
  occurred_at: string;
  codes: string[];
  /** For a card: debit (it belongs to a bank account), credit (a card of its own), or null when the message does not say. */
  card_type: "debit" | "credit" | null;
}

export type ReadResult =
  | { status: "parsed"; transaction: ParsedSms }
  /** A bank message that moves no money: balance_only, mandate_setup, upcoming, declined. */
  | { status: "ignored"; reason: string }
  /** An error code, safe to store and log. */
  | { status: "failed"; reason: string };

const IST_MS = 5.5 * 3_600_000;
const DAY_MS = 86_400_000;

const re = (source: string, flags = "i"): RegExp => new RegExp(source, flags);
const g = (r: RegExp): RegExp => new RegExp(r.source, r.flags.includes("g") ? r.flags : `${r.flags}g`);

const AMOUNT = String.raw`([\d,]*\d(?:\.\d{1,2})?)`;
const CURRENCY = String.raw`(?:\b(?:rs|inr)(?![a-z])[.:]?|₹)\s*`;
const MONEY = re(String.raw`(?:${CURRENCY}|\b(?:debited|credited)\s+(?:by|with|for)\s+)${AMOUNT}`);
const MAX_PAISE = 10 ** 13; // Rs 10,000 crore: anything above is not a real amount
const FOREIGN = re(String.raw`\b(?:USD|EUR|GBP|AED|SGD)\s*\d`);
// Words right before an amount that make it a balance or a limit.
const NOT_PAID = re(String.raw`\b(?:bal|balance|lmt|limit|due|outstanding)\b[^\d!]{0,15}$`);
const BAL_WORD = String.raw`(?:\b|(?<=avl)|(?<=avbl))bal(?:ance)?\b`;
const VERB_WORDS = "(?:debited|credited|spent|withdrawn|paid)";
const BALANCE = re(
  String.raw`${BAL_WORD}(?:(?!${VERB_WORDS})[^\n!]){0,60}?(?:${CURRENCY})${AMOUNT}(\s*DR\b)?` +
    String.raw`|${BAL_WORD}\.?\s*(?:(?:is|of)\s+)?[:-]?\s*${AMOUNT}(\s*DR\b)?`,
);
const DEBIT = re(
  String.raw`\b(?:debited|debit\s+(?:of|by)|a\s+debit|transferred|spent|withdrawn|sent|paid|purchase|charged|deducted|used)\b` +
    // Bank of Baroda: "Rs 250 Dr. from A/C"; HDFC card UPI: a message that opens with "Txn Rs".
    String.raw`|\bdr\b\.?(?=\s+from\b)|^\s*txn\s+(?:rs|inr)\b`,
);
const CREDIT = re(
  String.raw`\b(?:credited|credit\s+of|received|deposited|deposit\s+of|refunded|reversed)\b` +
    String.raw`|\bcr\b\.?(?=\s+(?:to|in)\s+(?:your\s+)?a/?c\b)`,
);
const DECLINED = re(String.raw`\b(?:declined|failed|unsuccessful|could\s+not\s+be|not\s+processed)\b`);
// Proof that money did move, even in a message about a failure.
const MOVED = re(String.raw`\b(?:debited|deducted|credited|reversed|refunded)\b`);
const NOT_YET = re(String.raw`\b(?:will|shall|to)\s+be\s+(?:auto[\s-]*)?\w+|\b(?:will|shall|is|are)\s+gett?(?:ing)?\s+\w+`, "gi");
const NOT_DONE = re(
  String.raw`\bif\b[^.,;]{0,40}?\b(?:debited|deducted)\b|\b(?:not|never)\s+(?:been\s+)?(?:debited|deducted|credited)\b|\b(?:could\s+not|failed\s+to)\s+be\s+\w+` +
    // "Ignore if paid" closes an autopay alert: it says nothing about money that moved (CR-083).
    String.raw`|\bif\b[^.,;]{0,40}?\b(?:paid|made|received|settled|cleared)\b` +
    String.raw`|\bignore\b[^.;]{0,40}?\balready\s+paid\b`,
  "gi",
);
const PENDING = re(String.raw`\b(?:due|requested|requests?\s+money)\b`);
const MANDATE = re(String.raw`\b(?:mandate|autopay)\b`);
const SETUP = re(String.raw`\b(?:created|registered|set\s*up|revoked|cancelled|modified|paused|approved|activated)\b`);
// Words of an offer: whatever amount follows has not moved.
const OFFER = re(
  String.raw`\b(?:can|could|may|might|would)\s+be\s+(?:credited|debited|yours)\b|\bpre[\s-]*approved\b|\bapply\s+now\b|\beligible\b|\bget\s+(?:up\s*to\b|flat\b|rs\b|inr\b|₹)|\blimit\s+raised\b|\bT&C`,
);
// Fraud advice at the end of a message: not part of the transaction.
const ADVICE = re(String.raw`\b(?:not\s+(?:you|u\b|done\s+by)|if\s+not|to\s+block|to\s+dispute|call\s+\d)`);
// Which side of a transfer the reader is on.
const TO_PAYEE = re(String.raw`\bcredited\s+to\s+(?:the\s+)?(?:beneficiary|payee)\b`);
const FROM_MINE = re(String.raw`\bfrom\s+your\s+(?:\w+\s+){0,2}?(?:a/c|acct?|account)\b\.?\s*[x*\d]`);
const TO_MINE = re(String.raw`\b(?:to|in|into)\s+your\s+(?:\w+\s+){0,2}?(?:a/c|acct?|account)\b|\bpaid\s+to\s+you\b`);
// Card or account, an optional masked prefix, then the last digits.
const ACCOUNT = re(
  String.raw`\b(a/c|acct|account|ac|card)(?![a-wyz])\.?\s*(?:(?:no|number)\b\.?\s*)?` +
    String.raw`(?:ending\s*(?:with\s+|in\s+)?)?[:-]?\s*(?:\d{1,6}[ -]?(?=[x*]))?` +
    // ICICI writes three digits after the mask (XX234); Bank of Baroda masks with dots (...1234).
    String.raw`(?:(?:[x*]|\.{2,})(?:[x*.]|[ -](?=[x*\d]))*(\d{3,})|(\d{4,}))(?!\d)`,
);
// HDFC autopay: "debited from HDFC Bank XX1234", with no word for the account.
const BANK_ACCOUNT = re(String.raw`\b(bank)\s+[x*]+(\d{3,})(?!\d)`);
const YOUR_BEFORE = re(String.raw`\byour\s+$`);
const FROM_BEFORE = re(String.raw`\bfrom\s+(?:\w+\s+){0,3}$`);
const TO_BEFORE = re(String.raw`\b(?:to|in|into)\s+(?:(?:the|your|beneficiary|payee|bank)\s+){0,2}$`);
const REF = [
  re(String.raw`\bUPI(?:\s*[:/]\s*|\s+)(?:P2[AM]/)?(\d{9,})`),
  // HDFC: "For IMPS -NAME- 634810634341"; ICICI: "IMPS:634812345687"; Axis: "NEFT/AXOIC12345678/"
  re(String.raw`\bIMPS\s*-[^-\n]{1,50}-\s*(\d{9,})`),
  re(String.raw`\b(?:IMPS|NEFT|RTGS)\s*[:/]\s*((?=[A-Z]*\d)[A-Z0-9]{8,})(?![A-Z0-9])`),
  // HDFC: "NEFT Cr-IFSC-PAYER-PAYEE-UTR"
  re(String.raw`\bNEFT\s*Cr-[A-Z]{4}0[A-Z0-9]{6}-(?:[^-\n]*-)*?([A-Z]{4}[A-Z0-9]*\d{8,})`),
  re(
    String.raw`\b(?:ref(?:erence|no)?|rrn|utr|txn\s*(?:id|no))\b\.?\s*(?:(?:no|number|id)\b\.?\s*)?(?:is\s+)?[:#-]?\s*([A-Z]{0,8}\d{6,}[A-Z0-9]*)`,
  ),
];
const VPA = re(String.raw`(?<![\w.-])([\w.-]{2,}@[a-z]{2,})\b(?!\.\w)`);
const NO_NAME = String.raw`(?:a/c|ac|acct|account|your|you|the|card|vpa|block|rs|inr|neft|imps|rtgs|upi)\b`;
const NAME =
  String.raw`(?!${NO_NAME}|(?:rs|inr)\.?\s*\d)(?:transfer\s+(?:from|to)\s+)?` +
  // A store number in front is not part of the name: "13250 Apollo Pharmacy" (CR-084).
  String.raw`(?:\d{4,9}[ -]+(?!${NO_NAME}|(?:hrs|hours|on|via|at|is|for|ref)\b))?` +
  // A short number is: "24 SEVEN", "1MG". Not a date, a time or a count.
  String.raw`((?:\d{1,3} ?(?!(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?![a-z])` +
  String.raw`|(?:am|pm|hrs?|hours?|mins?|minutes?|days?|months?|years?|st|nd|rd|th|lakhs?|lacs?|crores?)\b))?` +
  String.raw`[A-Za-z][\w &'*./-]{1,40}?)`;
// The payee alone on its line, whatever it is written with: "To THE BAKERY", "To CAFE @ PARK".
const TO_LINE = re(String.raw`\n[ \t]*To[ \t]*:?[ \t]+([^\n]{2,41}?)[ \t]*\n`);
const TO_LINE_ACCOUNT = re(String.raw`\b(?:a/?c|acct|account|card)\b[^\n]*\d{3}|[x*]{2,}\d`);
const HAS_LETTER = /[A-Za-z\u0080-\uffff]/;
const STORE_NO = /^\d{4,9}[ -]+(?=[A-Za-z])/;
const NAME_END =
  String.raw`(?=\s+(?:on|via|ref|refno|upi|avl|avbl|bal|dt|at|for|to|towards|from|credited|debited|is|has)\b|\s*[.;,(\n]|\s+\d{1,2}[-/]|\s*$)`;
const PATH_NAME = re(String.raw`\bUPI/(?:P2[AM]/)?\d{6,}/([^/\n.]{2,40})`);
const ICICI_NAME = re(String.raw`;\s*${NAME}\s+credited\b`);
const DEBIT_NAME = re(String.raw`\b(?:trf\s+to|txn\s+with|towards|at|to|info:)\s+${NAME}${NAME_END}`);
// ICICI card: "on 14-Dec-26 on AMAZON"
const ON_NAME = re(String.raw`(?<=\d)\s+on\s+${NAME}${NAME_END}`);
// Axis card: the shop stands alone on the line after the date and time.
const LINE_NAME = re(String.raw`\d\d:\d\d(?::\d\d)?(?:\s*IST)?\s*\n(?!\s*(?:avl|avbl|not\s+you|bal)\b)([A-Za-z][^\n]{1,40}?)\s*\n`);
const CREDIT_NAME = re(String.raw`\b(?:from|by|info:)\s+${NAME}${NAME_END}`);
// Wordings that carry the other side in a code, a mobile mask or only as an account tail.
const END_OF_NAME = String.raw`(?=\s+(?:Kotak|HDFC|SBI|ICICI|Axis|Bank)\b|\s*[.;,(\n]|\s*$)`;
const NACH_NAME = re(String.raw`\btowards\s+NACH-(?:[A-Za-z]{2,5}|\d+)-\s*([A-Za-z][^\n(;,]{2,50}?)${END_OF_NAME}`);
const MOBILE_NAME = re(String.raw`\blinked\s+to\s+mobile(?:\s+(?:no|number)\.?)?\s*[\dXx*]+-([A-Za-z][A-Za-z .]{1,40}?)(?=\s*[(.;,\n]|\s*$)`);
// NEFT: HDFC "NEFT Cr-IFSC-PAYER-", Axis "NEFT/UTR/PAYER", ICICI and others "NEFT-PAYER".
const NEFT_NAME = [
  re(String.raw`\bNEFT\s*Cr-[A-Z]{4}0[A-Z0-9]{6}-([A-Za-z][^-\n]{1,50}?)\s*-`),
  re(String.raw`\b(?:NEFT|RTGS)/[A-Z0-9]{8,}/([A-Za-z][^/\n.]{1,40})`),
  re(String.raw`\b(?:NEFT|RTGS)-(?!Cr\b)([A-Za-z][A-Za-z0-9 &]{1,40}?)(?=\s*[.,;(\n-]|\s+(?:avl|avbl|on|ref|bal)\b|\s*$)`),
];
const IMPS_NAME = re(String.raw`\bIMPS\s*-\s*([A-Za-z][A-Za-z .]{1,40}?)\s*-`);
const TO_ACCOUNT = re(String.raw`(?:\b(?:to|and)|&)\s+(?:a/?c|acct)\s*(?:no\.?\s*)?[x*]*(\d{3,4})(?!\d)`);
const NACH = re(String.raw`\bNACH\b`);
// The bank gives no name at all: say how the money moved instead of leaving the payee unknown.
const UNNAMED: [RegExp, string][] = [
  [re(String.raw`\bNEFT\b`), "NEFT transfer"],
  [re(String.raw`\bIMPS\b`), "IMPS transfer"],
  [re(String.raw`\bRTGS\b`), "RTGS transfer"],
  [re(String.raw`\b(?:debit|credit)\s+by\s+transfer\b`), "Bank transfer"],
];
const NOT_A_NAME = re(String.raw`^(?:neft|imps|rtgs|upi|atm|pos|transfer|dr|mr|mrs|ms|shri|smt)$|\batm\b|\brs\b|\d{6,}`);

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const ISO_DATE = re(String.raw`(?<!\d)(20\d\d)-(\d\d)-(\d\d)(?!\d)`, "g");
const DATES = [
  re(String.raw`(?<!\d)(\d{1,2})([-/.])(\d{1,2})\2(20\d\d|\d\d)(?!\d)`, "gi"),
  re(String.raw`(?<!\d)(\d{1,2})([-/. ]?)(${MONTHS.join("|")})[a-z]*\2(20\d\d|\d\d)(?!\d)`, "gi"),
];
const TIME = re(String.raw`(?<![\d:])([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?(?![\d:])`, "");

/** '1,234.5' to 123450, without floats. */
export function paise(amount: string): number {
  const [rupees = "0", fraction = ""] = amount.replace(/,/g, "").split(".");
  return Number(rupees) * 100 + Number(fraction.padEnd(2, "0"));
}

const two = (n: number): string => String(n).padStart(2, "0");

/** An instant as ISO 8601 in IST (+05:30), the way the server writes it. */
export function istIso(ms: number): string {
  const d = new Date(ms + IST_MS);
  const frac = d.getUTCMilliseconds() ? `.${String(d.getUTCMilliseconds()).padStart(3, "0")}` : "";
  return `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}T${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())}${frac}+05:30`;
}

/** Days since 1970 for dates that really exist, else null. */
function dayNumber(year: number, month: number, day: number): number | null {
  const ms = Date.UTC(year, month - 1, day);
  const d = new Date(ms);
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day ? ms / DAY_MS : null;
}

/** Every date in the message, in order, as days since 1970, with where it starts. */
export function datesIn(body: string): { at: number; day: number }[] {
  const found: { at: number; year: string; month: string; day: string }[] = [];
  for (const m of body.matchAll(ISO_DATE)) found.push({ at: m.index, year: m[1]!, month: m[2]!, day: m[3]! });
  for (const pattern of DATES) for (const m of body.matchAll(pattern)) found.push({ at: m.index, year: m[4]!, month: m[3]!, day: m[1]! });
  found.sort((a, b) => a.at - b.at || (a.year < b.year ? -1 : a.year > b.year ? 1 : 0));
  const out: { at: number; day: number }[] = [];
  for (const f of found) {
    const month = /^\d+$/.test(f.month) ? Number(f.month) : MONTHS.indexOf(f.month.toLowerCase()) + 1;
    const n = dayNumber(Number(f.year) + (f.year.length === 2 ? 2000 : 0), month, Number(f.day));
    if (n !== null) out.push({ at: f.at, day: n });
  }
  return out;
}

const dates = (body: string): number[] => datesIn(body).map((d) => d.day);

/** The date and time in the message (IST), falling back to when it arrived. */
function occurredAt(body: string, receivedMs: number): string {
  const received = new Date(receivedMs + IST_MS);
  const today = Math.floor((receivedMs + IST_MS) / DAY_MS);
  // A date far from the arrival is a due date or a validity, not the transaction.
  const day = dates(body).find((d) => today - d >= -1 && today - d <= 30) ?? today;
  const clock = TIME.exec(body);
  const atMs = clock
    ? (Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3] ?? 0)) * 1000
    : // No time in the message: the time of arrival tells two payments of one day apart.
      (received.getUTCHours() * 3600 + received.getUTCMinutes() * 60 + received.getUTCSeconds()) * 1000 + received.getUTCMilliseconds();
  const value = day * DAY_MS + atMs - IST_MS;
  return istIso(value <= receivedMs + DAY_MS ? value : receivedMs);
}

const DEBIT_CARD = re(String.raw`\bdebit\s+card\b`);
const CREDIT_CARD = re(String.raw`\bcredit\s+card\b`);

function cardType(text: string, kind: string): "debit" | "credit" | null {
  if (kind !== "card") return null;
  if (DEBIT_CARD.test(text)) return "debit";
  return CREDIT_CARD.test(text) ? "credit" : null;
}

/** (balance in paise, negative when overdrawn; where balance amounts start). */
function balance(text: string): { value: number | null; starts: Set<number> } {
  let value: number | null = null;
  const starts = new Set<number>();
  for (const m of text.matchAll(g(BALANCE))) {
    const group = m[1] !== undefined ? 1 : 3;
    const amount = m[group]!;
    const end = m.index + m[0].length - (m[group + 1]?.length ?? 0);
    starts.add(end - amount.length);
    const p = paise(amount);
    if (value === null && p <= MAX_PAISE) value = m[group + 1] ? -p : p;
  }
  return { value, starts };
}

/** The first amount that is not a balance or a limit. */
function firstAmount(text: string): number | null {
  const { starts } = balance(text);
  for (const m of text.matchAll(g(MONEY))) {
    const start = m.index + m[0].length - m[1]!.length;
    const before = text.slice(Math.max(0, m.index - 30), m.index);
    if (!starts.has(start) && !NOT_PAID.test(before)) return paise(m[1]!);
  }
  return null;
}

function directionOf(done: string): "debit" | "credit" | null {
  const debit = DEBIT.exec(done);
  const credit = CREDIT.exec(done);
  if (!debit && !credit) return null;
  if (TO_PAYEE.test(done) || FROM_MINE.test(done)) return "debit";
  if (TO_MINE.test(done) && !/\bdebited\b/i.test(done)) return "credit";
  if (debit && (!credit || debit.index <= credit.index)) return "debit";
  return "credit";
}

/** The account of the reader, not that of the other side of a transfer. */
function accountOf(text: string, direction: string): RegExpExecArray | null {
  const [near, far] = direction === "debit" ? [FROM_BEFORE, TO_BEFORE] : [TO_BEFORE, FROM_BEFORE];
  const mentions = [...text.matchAll(g(ACCOUNT))].map((m) => ({ m, before: text.slice(Math.max(0, m.index - 30), m.index) }));
  for (const { m, before } of mentions) if (near.test(before)) return m as RegExpExecArray;
  // "DEBITED to your account XXX1234" (Canara): "to your" never names the payee.
  const otherSide = (before: string): boolean => far.test(before) && !(direction === "debit" && YOUR_BEFORE.test(before));
  return (mentions.find(({ before }) => !otherSide(before))?.m as RegExpExecArray | undefined) ?? (mentions.length === 0 ? BANK_ACCOUNT.exec(text) : null);
}

const CARD_BEFORE = re(String.raw`\bcard\s+(?:no\.?\s*)?$`);

/** A card, also when the bank writes "Credit Card Account 4xxx5678". */
function accountKind(text: string, account: RegExpExecArray | null): "bank" | "card" {
  if (account === null) return "bank";
  if (account[1]!.toLowerCase() === "card") return "card";
  return CARD_BEFORE.test(text.slice(Math.max(0, account.index - 20), account.index)) ? "card" : "bank";
}

const clean = (name: string): string => name.split(/\s+/).filter(Boolean).join(" ").replace(/^[ .\-/]+|[ .\-/]+$/g, "");
const usable = (name: string): boolean => name.length > 1 && !NOT_A_NAME.test(name);

function counterparty(text: string, direction: string): string | null {
  const path = PATH_NAME.exec(text);
  if (path) return path[1]!.trim().replace(STORE_NO, "");
  const vpa = VPA.exec(text);
  if (vpa) return vpa[1]!;
  for (const pattern of [NACH_NAME, MOBILE_NAME, IMPS_NAME, ...NEFT_NAME]) {
    const found = pattern.exec(text);
    if (found) {
      const name = clean(found[1]!);
      if (usable(name)) return name;
    }
  }
  const patterns = direction === "debit" ? [ICICI_NAME, DEBIT_NAME, ON_NAME, LINE_NAME] : [CREDIT_NAME];
  for (const pattern of patterns) {
    for (const m of text.matchAll(g(pattern))) {
      const name = clean(m[1]!);
      if (usable(name)) return name;
    }
  }
  if (direction === "debit") {
    const line = TO_LINE.exec(text)?.[1];
    if (line && HAS_LETTER.test(line) && !TO_LINE_ACCOUNT.test(line)) {
      const name = clean(clean(line).replace(STORE_NO, ""));
      if (usable(name)) return name;
    }
    const tail = TO_ACCOUNT.exec(text);
    if (tail) return `Account ending ${tail[1]}`;
    if (NACH.test(text)) return "NACH debit";
  }
  for (const [pattern, label] of UNNAMED) if (pattern.test(text)) return label;
  return null;
}

/** A message that states no movement of money. Ignored only when that is certain: an ignored body is deleted. */
function withoutVerb(text: string): ReadResult {
  if (MANDATE.test(text) && SETUP.test(text)) return { status: "ignored", reason: "mandate_setup" };
  if (g(NOT_YET).test(text) || PENDING.test(text)) return { status: "ignored", reason: "upcoming" };
  if (BALANCE.test(text) && firstAmount(text) === null) return { status: "ignored", reason: "balance_only" };
  return { status: "failed", reason: "no_direction" };
}

/** The account and balance of a message that only states a balance, or null. A card states a limit, never a balance. */
export function readBalance(body: string): { last4: string; paise: number } | null {
  const account = ACCOUNT.exec(body);
  const { value } = balance(body);
  if (!account || value === null || accountKind(body, account) === "card") return null;
  return { last4: (account[2] ?? account[3]!).slice(-4), paise: value };
}

/**
 * Every account and balance in a message that only states balances. One reply can list all the accounts of a phone
 * number. They are paired in order, and only when each account has exactly one balance; anything else reads as one.
 */
export function readBalances(body: string): { last4: string; paise: number }[] {
  const at: { index: number; last4?: string; paise?: number }[] = [];
  for (const m of body.matchAll(g(ACCOUNT))) {
    if (accountKind(body, m as RegExpExecArray) === "card") continue; // "Not you? Block card ending 5678"
    at.push({ index: m.index, last4: (m[2] ?? m[3]!).slice(-4) });
  }
  for (const m of body.matchAll(g(BALANCE))) {
    const p = paise((m[1] ?? m[3])!);
    at.push({ index: m.index, paise: m[2] || m[4] ? -p : p });
  }
  at.sort((a, b) => a.index - b.index);
  const accounts = at.filter((x) => x.last4 !== undefined);
  const inTurn = at.every((x, i) => i === 0 || (x.last4 === undefined) !== (at[i - 1]!.last4 === undefined));
  if (accounts.length > 1 && inTurn && at.length === accounts.length * 2 && new Set(accounts.map((a) => a.last4)).size === accounts.length) {
    const figures = at.filter((x) => x.paise !== undefined);
    return accounts.map((a, i) => ({ last4: a.last4!, paise: figures[i]!.paise! }));
  }
  const one = readBalance(body);
  return one ? [one] : [];
}

const ACCOUNT_BALANCE = re(String.raw`\b(?:avl|avbl|avail|available|account|a/c|clear|clr)\.?\s*bal(?:ance)?\b[^\n!]{0,40}?${CURRENCY}\d`);
const OTHER_BALANCE = re(String.raw`\b(?:min(?:imum)?|maintain|points?|rewards?|fastag|wallet|loan|outstanding|due|card|limit)\b`);

/** The balance of a message that names no account at all, or null. Only plain words for what an account holds. */
export function balanceWithoutAccount(body: string): number | null {
  return ACCOUNT.test(body) || !ACCOUNT_BALANCE.test(body) || OTHER_BALANCE.test(body) ? null : balance(body).value;
}

/** receivedAt: anything Date can read (the phone passes an ISO string). */
export function parseSms(body: string, receivedAt: string): ReadResult {
  const receivedMs = Date.parse(receivedAt);
  const advice = ADVICE.exec(body);
  const text = advice && advice.index > 20 ? body.slice(0, advice.index) : body;
  const done = text.replace(NOT_YET, " ").replace(NOT_DONE, " ");
  if (DECLINED.test(text) && !MOVED.test(done)) return { status: "ignored", reason: "declined" };
  const direction = directionOf(done);
  if (direction === null) return withoutVerb(text);

  if (OFFER.test(text)) return { status: "failed", reason: "offer" };
  if (FOREIGN.test(text)) return { status: "failed", reason: "foreign_currency" };
  const amount = firstAmount(text);
  if (!amount) return { status: "failed", reason: "no_amount" };
  if (amount > MAX_PAISE) return { status: "failed", reason: "bad_amount" };

  const account = accountOf(text, direction);
  const ref = REF.map((p) => p.exec(text)).find((m) => m !== null)?.[1] ?? null;
  if (account === null && ref === null) return { status: "failed", reason: "no_account" }; // a notice, not a transaction
  const codes = extractCodes(text);
  const mode = modeFor(codes);
  const kind = accountKind(text, account);
  return {
    status: "parsed",
    transaction: {
      amount_paise: amount,
      direction,
      mode,
      account_last4: account ? (account[2] ?? account[3]!).slice(-4) : null,
      account_kind: kind,
      counterparty_raw: mode === "atm" ? null : counterparty(text, direction),
      ref_no: ref,
      // On a card the figure is a limit or an outstanding, never the balance of an account.
      balance_after_paise: kind === "card" ? null : balance(text).value,
      occurred_at: occurredAt(text, receivedMs),
      codes,
      card_type: cardType(text, kind),
    },
  };
}
