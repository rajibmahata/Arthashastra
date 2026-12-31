/** Money and date text for the UI. Money is integer paise; there is no float arithmetic on it. */

const MINUS = "−"; // a true minus sign, not a hyphen

/** 1234567 -> "12,34,567" (Indian grouping). Input is a non-negative integer. */
export function groupIndian(n: number): string {
  const s = String(Math.trunc(n));
  if (s.length <= 3) return s;
  const head = s.slice(0, -3);
  const tail = s.slice(-3);
  return `${head.replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${tail}`;
}

export interface FormatOptions {
  /** Lakh and crore shorthand for 1 lakh and above: Rs 24.1L, Rs 1.2Cr. Below that, full digits. */
  compact?: boolean;
  /** Always show paise (Rs 1,200.00). Default: only when non-zero. */
  paise?: boolean;
  /** Put + in front of positive amounts (for income rows). */
  signed?: boolean;
}

const LAKH = 100_000 * 100; // paise in a lakh
const CRORE = 100 * LAKH;

function trimmed(tenths: number): string {
  const whole = Math.trunc(tenths / 10);
  const frac = tenths % 10;
  return frac === 0 ? String(whole) : `${whole}.${frac}`;
}

export function formatINR(paise: number, opts: FormatOptions = {}): string {
  if (!Number.isInteger(paise)) throw new RangeError("money must be integer paise");
  const negative = paise < 0;
  const abs = Math.abs(paise);
  let body: string;
  if (opts.compact && abs >= CRORE) {
    body = `₹${trimmed(Math.round(abs / (CRORE / 10)))}Cr`;
  } else if (opts.compact && abs >= LAKH) {
    const tenths = Math.round(abs / (LAKH / 10));
    body = tenths >= 1000 ? `₹1Cr` : `₹${trimmed(tenths)}L`;
  } else {
    const rupees = Math.trunc(abs / 100);
    const rest = abs % 100;
    // Compact rounds, except under Rs 100: a charge of Rs 17.70 or 40 paise is never shown as Rs 18 or Rs 0.
    const showPaise = opts.paise === true || (rest !== 0 && (!opts.compact || abs < 10_000));
    body = `₹${groupIndian(rupees)}${showPaise ? `.${String(rest).padStart(2, "0")}` : ""}`;
    if (opts.compact && rest >= 50 && !showPaise) body = `₹${groupIndian(rupees + 1)}`;
  }
  if (negative) return `${MINUS}${body}`;
  return opts.signed && paise > 0 ? `+${body}` : body;
}

/** Percent of a total, whole number, never NaN. */
export function percent(part: number, total: number): number {
  return total === 0 ? 0 : Math.round((part / total) * 100);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-05" -> "5 Dec". With year: "5 Dec 2026". */
export function formatDay(iso: string, withYear = false): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return iso;
  return `${d} ${MONTHS[m - 1]}${withYear ? ` ${y}` : ""}`;
}

/** "2026-12" -> "December 2026". */
export function formatMonth(ym: string): string {
  const full = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const [y, m] = ym.split("-").map(Number);
  return y && m ? `${full[m - 1]} ${y}` : ym;
}

/** "2026-12" -> "December", where the year is clear. */
export const monthOnly = (ym: string): string => formatMonth(ym).split(" ")[0]!;

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** "2026-12-12" -> "Saturday, 12 December". */
export const longDay = (day: string): string => `${WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()]}, ${Number(day.slice(8))} ${monthOnly(day.slice(0, 7))}`;

/** Whole days from today to a due day, as words: "Due today", "Due in 3 days", "2 days overdue". */
export function dueWords(days: number): string {
  if (days === 0) return "Due today";
  if (days === 1) return "Due tomorrow";
  if (days > 1) return `Due in ${days} days`;
  return days === -1 ? "1 day overdue" : `${-days} days overdue`;
}

/** Last 4 of an account, shown the same everywhere: "xx1234". */
export const maskLast4 = (last4: string): string => `xx${last4}`;
