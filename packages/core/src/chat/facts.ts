// A fact is one number a tool produced. Answers may only show numbers that are facts (AC14.2).
// Money is integer paise; it is turned into rupees only when printed.

export type FactKind = "paise" | "count" | "percent" | "days";
export interface Fact {
  kind: FactKind;
  value: number;
}

export const paise = (value: number): Fact => ({ kind: "paise", value });
export const count = (value: number): Fact => ({ kind: "count", value });
export const percent = (value: number): Fact => ({ kind: "percent", value });
export const days = (value: number): Fact => ({ kind: "days", value });

/** Rupees with Indian digit grouping: 123456 paise-free "1,23,456"; paise only when there are some. */
export function inr(valuePaise: number): string {
  const neg = valuePaise < 0;
  const abs = Math.abs(Math.round(valuePaise));
  const whole = Math.trunc(abs / 100);
  const frac = abs % 100;
  const s = String(whole);
  const head = s.slice(0, -3);
  const grouped = head ? `${head.replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${s.slice(-3)}` : s;
  return `${neg ? "-" : ""}₹${grouped}${frac ? `.${String(frac).padStart(2, "0")}` : ""}`;
}

export function show(f: Fact): string {
  switch (f.kind) {
    case "paise":
      return inr(f.value);
    case "percent":
      return `${f.value}%`;
    case "days":
      return `${f.value} ${f.value === 1 ? "day" : "days"}`;
    default:
      return String(f.value);
  }
}

/** Month names for answers: "2026-12" -> "December 2026". */
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const monthName = (ym: string): string => `${MONTHS[Number(ym.slice(5, 7)) - 1] ?? ym} ${ym.slice(0, 4)}`;
export const MONTH_NAMES = MONTHS;
export const shortDay = (day: string): string => `${Number(day.slice(8, 10))} ${(MONTHS[Number(day.slice(5, 7)) - 1] ?? "").slice(0, 3)}`;

// ---- grounding

const DATE_WORDS = "Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec";
const MONTH_FULL = MONTHS.join("|");

/** Numbers in the text that are not dates or month and year labels. Dates are shown from the data itself, not computed. */
export function numbersIn(text: string): string[] {
  const cleaned = text
    .replace(new RegExp(`\\b\\d{1,2} (?:${DATE_WORDS})\\b(?: \\d{4})?`, "g"), " ")
    .replace(new RegExp(`\\b(?:${MONTH_FULL}) \\d{4}\\b`, "g"), " ")
    .replace(/\b\d{4}-\d{2}(?:-\d{2})?\b/g, " ")
    .replace(/\b\d{4}\b(?=\W|$)/g, (y) => (Number(y) >= 1990 && Number(y) <= 2100 ? " " : y));
  return cleaned.match(/-?₹\d+(?:,\d+)*(?:\.\d{2})?|\d+%|\d+/g) ?? [];
}

const key = (f: Fact): string => (f.kind === "paise" ? `m${Math.abs(f.value)}` : f.kind === "percent" ? `p${f.value}` : `n${f.value}`);

function keyOf(token: string): string {
  if (token.includes("₹")) return `m${Math.round(Number(token.replace(/[^0-9.]/g, "")) * 100)}`;
  if (token.endsWith("%")) return `p${token.slice(0, -1)}`;
  return `n${token}`;
}

/** Numbers in `text` that no fact accounts for. Empty means every number is grounded. */
export function ungrounded(text: string, facts: readonly Fact[]): string[] {
  const allowed = new Set(facts.map(key));
  return numbersIn(text).filter((t) => !allowed.has(keyOf(t)));
}
