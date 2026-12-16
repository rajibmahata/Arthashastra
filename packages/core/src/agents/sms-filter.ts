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
