/**
 * Phone side SMS filter: only bank senders, never one time codes (AC2.1).
 * A port of services/arthashastra/parsers/sms/filter.py. Both are tested against the same
 * cases in fixtures/sms-filter-cases.json, so they cannot drift apart unnoticed.
 */
import { BANK_HEADERS } from "./sms-headers";

const SENDER = /^(?:[A-Z]{2}-)?([A-Z0-9]{6})(?:-[STG])?$/;

/** The sender in upper case if it is a bank header on the list, else null. */
export function bankHeader(sender: string): string | null {
  const upper = sender.toUpperCase();
  const m = SENDER.exec(upper);
  return m && BANK_HEADERS.has(m[1]!) ? upper : null;
}

/** The 6 character header of an accepted sender. */
export function headerCode(sender: string): string {
  const m = SENDER.exec(sender.toUpperCase());
  if (!m) throw new Error("not a header sender");
  return m[1]!;
}

const STRONG =
  String.raw`(?:otp|one[\s-]*time[\s-]*(?:password|passcode|pin|code)|pass\s*code|password|(?:verification|secure|security)\s+code)`;
const WEAK =
  String.raw`(?:(?<!pin )(?<!promo )(?<!coupon )(?<!ifsc )(?<!swift )(?<!branch )code|[mt]?pin(?!\s*code))`;
const WORD = String.raw`\b(?:${STRONG}|${WEAK})\b`;
const re = (source: string, flags = "si"): RegExp => new RegExp(source, flags);

const CODE_WORD = re(WORD);
const RUN = re(String.raw`(?<![\w.,/*+])(?<!\d-)(?<![x]-)\d{4,8}(?![\w/*]|[.,-]\d)`, "gi");
const NOT_A_CODE = re(
  String.raw`(?:(?:\b(?:rs|inr|amt|amount)\.?|₹)\s*` +
    String.raw`|\b(?:bal|balance|lmt|limit)\b\.?\s*(?:(?:is|of)\s+)?[:=-]?\s*` +
    String.raw`|\b(?:ref|refno|reference|utr|rrn|id)\b\.?\s*(?:(?:no|number|id)\b\.?\s*)?(?:is\s+)?[:#=-]?\s*` +
    String.raw`|\b(?:card|a/c|ac|acct|account|ending|block)\b\.? *(?:(?:no|number)\b\.? *|(?:with|in) +)?` +
    String.raw`|\b(?:call|dial|helpline|contact|phone|toll[\s-]*free)\b(?:\s+us)?(?:\s+(?:on|at))?\s*[:=-]?\s*` +
    String.raw`|\bto\s+)$`,
);
const TOLL_FREE = re(String.raw`(?<!\d)1[89]00(?:[ -]\d{3,4}){1,2}(?!\d)`, "g");
const TIME = /^(?:[01]\d|2[0-3])[0-5]\d$/;
const TIME_AFTER = /^\s*hrs?\b/i;
const TIME_BEFORE = /(?:@|\bat)\s*$/i;
const YEAR = /^(?:19|20)\d\d$/;

const BOUND_BEFORE = re(
  String.raw`(?:${WORD}(?:(?!(?<!\brs)(?<!\bno)[.!?]\s).){0,120}?(?:\bis\b|[:=])\s*` +
    String.raw`|\b${STRONG}\b(?:\s*[-(]\s*|\s+))$`,
);
const BOUND_AFTER = re(String.raw`^\s+(?:is|as)\s+(?:(?:your|the|an?)\s+)?(?:[\w'&]+[\s/-]+){0,5}?\(?${WORD}`);
const USE_BEFORE = re(String.raw`\b(?:use|enter)\s+(?:(?:otp|code)\s+)?$`);
const USE_AFTER = re(String.raw`^\s+(?:to|as|for)\b`);
const NOT_YET = re(String.raw`\b(?:to|will|shall)\s+be\s+(?:auto[\s-]*)?\w+`, "gsi");
const DONE = re(
  String.raw`\b(?:debited|credited|spent|withdrawn|sent|received|paid|refunded|charged|transferred|deducted|(?:was|been)\s+used)\b` +
    String.raw`|\b(?:txn|transaction|payment)\b[^!]{0,100}?\bsuccessful\b`,
);
const WARNING = re(
  String.raw`\b(?:(?:never|do\s*not|don'?t|not\s+to)\s+(?:share|disclose|reveal|give)` +
    String.raw`|never\s+(?:ask(?:s|ed)?|call(?:s|ed)?)\b|share\b(?=[^.!,;:]*\bwith\s+(?:no\s*one|nobody))` +
    String.raw`|keep\b(?=[^.!,;:]*\b(?:secret|safe|private|confidential)\b))(?:(?!\d{4})[^.!,;:])*`,
  "gsi",
);

interface Run {
  start: number;
  end: number;
  text: string;
}

function codeRuns(body: string): Run[] {
  const phones = [...body.matchAll(TOLL_FREE)].map((m) => [m.index!, m.index! + m[0].length] as const);
  const runs: Run[] = [];
  for (const m of body.matchAll(RUN)) {
    const start = m.index!;
    const before = body.slice(Math.max(0, start - 40), start);
    if (phones.some(([s, e]) => s <= start && start < e) || NOT_A_CODE.test(before)) continue;
    const end = start + m[0].length;
    if (TIME.test(m[0]) && (TIME_AFTER.test(body.slice(end)) || TIME_BEFORE.test(before))) continue;
    runs.push({ start, end, text: m[0] });
  }
  return runs;
}

function bound(body: string, run: Run): boolean {
  const before = body.slice(Math.max(0, run.start - 160), run.start);
  const after = body.slice(run.end);
  return (
    BOUND_BEFORE.test(before) ||
    BOUND_AFTER.test(after) ||
    (USE_BEFORE.test(before) && USE_AFTER.test(after))
  );
}

/** True if the message carries a one time code. Same order of decisions as the server. */
export function isOtp(body: string): boolean {
  const runs = codeRuns(body);
  if (runs.some((r) => bound(body, r))) return true;
  if (DONE.test(body.replace(NOT_YET, " "))) return false;
  const stripped = body.replace(WARNING, (w) => (/\bthis\b/i.test(w) ? w : " "));
  return CODE_WORD.test(stripped) && runs.some((r) => !YEAR.test(r.text));
}

// ------------------------------------------------------------------ scam and phishing messages
// A message that passes the sender list can still be a scam: a spoofed header, or a look-alike alert with a link.
// It must never become a transaction. Rules are signals, not a blacklist of banks, and a guard keeps real
// bank alerts: a message with a debit or credit, an amount and an account or reference mask is only dropped for
// the strongest signals (a link to a shortener or odd domain, remote access apps, an APK, asking for secrets).
// Same rules as services/arthashastra/parsers/sms/filter.py; both run fixtures/sms-scam-cases.json.

// A domain on an odd ending is matched in lower case only: "UTR:123.Click here" is a sentence, not a link.
const ODD = String.raw`\b[a-z0-9-]+\.(?:xyz|top|click|info|online|site|icu|live|link|vip|cc|buzz|work|club|cyou|rest|monster|support)\b`;
const SHORT = String.raw`\b(?:bit\.ly|tinyurl\.com|t\.co|cutt\.ly|rb\.gy|is\.gd|shorturl\.at|wa\.me|t\.me|goo\.gl)/|https?://\d{1,3}(?:\.\d{1,3}){3}`;
const BAD_LINK_ODD = re(ODD, "");
const BAD_LINK_SHORT = re(SHORT, "i");
const LINK_PLAIN = re(String.raw`https?://|\bwww\.`, "i");
const badLink = (text: string): boolean => BAD_LINK_ODD.test(text) || BAD_LINK_SHORT.test(text);
const anyLink = (text: string): boolean => LINK_PLAIN.test(text) || badLink(text);
const LURE = re(
  String.raw`\b(?:blocked|suspend(?:ed)?|deactivat\w+|expir(?:e[sd]?|ing)|e-?kyc|kyc|(?:pan|aadhaar)\s+(?:card\s+)?(?:update|verif\w*|link\w*)` +
    String.raw`|immediately|urgent(?:ly)?|within\s+\d+\s*(?:hours?|hrs?|mins?|minutes?)|claim|redeem|lottery|prize|you\s+(?:have\s+)?won|gift` +
    String.raw`|refund\s+(?:is\s+)?(?:pending|waiting)|verify\s+(?:now|your)|update\s+(?:now|your)|last\s+(?:chance|day)|act\s+now|limited\s+time)\b`,
  "i",
);
const REMOTE = re(String.raw`(?:\b(?:anydesk|team\s*viewer|quick\s*support|airdroid|rustdesk)\b|\.apk\b|\b(?:install|download)\s+(?:the\s+)?(?:app|apk|application)\b)`, "i");
const ASKS = re(
  String.raw`\b(?:send|share|enter|provide|submit|reply\s+with|confirm)\b[^.!?\n]{0,40}?\b(?:card\s*(?:number|no)|cvv|atm\s*pin|upi\s*pin|password|net\s*banking\s*(?:id|password)|aadhaar|pan\s*(?:card\s*)?(?:number|no))\b`,
  "i",
);
const TXN_AMOUNT = re(String.raw`(?:\b(?:rs|inr)\.?|₹)\s*[\d,]+(?:\.\d{1,2})?`, "i");
const TXN_VERB = re(String.raw`\b(?:debited|credited|spent|withdrawn|paid|received|sent|transferred|purchase)\b`, "i");
const TXN_MASK = re(String.raw`(?:\b(?:a/c|ac|acct|account|card|upi)\b[^\n]{0,40}?(?:x{1,}|\*{1,}|\d)[x*\d]{2,}|\b(?:ref|refno|rrn|utr)\b[^\n]{0,12}?\d{6,})`, "i");

/** True if the message looks like a debit or credit alert (amount, verb and an account or reference). */
function looksLikeTransaction(body: string): boolean {
  return TXN_AMOUNT.test(body) && TXN_VERB.test(body) && TXN_MASK.test(body);
}

/** True if the message looks like a scam or phishing attempt. Such a message is never recorded or sent anywhere. */
export function isScam(body: string): boolean {
  const text = body.replace(WARNING, " "); // "never share your OTP, CVV or PIN" is a warning, not a request
  if (REMOTE.test(text) || ASKS.test(text)) return true;
  if (looksLikeTransaction(text)) return badLink(text);
  return anyLink(text) && LURE.test(text);
}
