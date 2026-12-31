// Turns a question into tool calls with plain rules. No model is involved, so it works offline and with the LLM off.
import type { SqlDb } from "../db/types";
import { istDay } from "../agents/ledger";
import { shiftMonth } from "../views/index";
import { MONTH_NAMES, monthName } from "./facts";
import { compareSpend, dues, findEntity, incomeTotal, largestPayments, leftToSpend, listTransactions, monthRangeOf, netWorthNow, spendTotal, topCategories, topMerchants, type Range, type ToolResult } from "./tools";

export interface Plan {
  intent: string;
  results: ToolResult[];
  range?: Range;
}

/** "this month", "last month", "december", "november 2026" (IST). Defaults to this month. */
export function parseRange(question: string, now: number): { ym: string; label: string } {
  const q = question.toLowerCase();
  const thisMonth = istDay(new Date(now).toISOString()).slice(0, 7);
  if (/\blast month\b|\bprevious month\b/.test(q)) {
    const ym = shiftMonth(thisMonth, -1);
    return { ym, label: monthName(ym) };
  }
  for (let i = 0; i < 12; i++) {
    const name = MONTH_NAMES[i]!.toLowerCase();
    const m = q.match(new RegExp(`\\b(?:${name}|${name.slice(0, 3)})\\b(?:\\s+(20\\d{2}))?`));
    if (m && (m[1] || name.length > 3 || /\b(in|of|for|during)\b/.test(q))) {
      const thisY = Number(thisMonth.slice(0, 4));
      const thisM = Number(thisMonth.slice(5, 7));
      const year = m[1] ? Number(m[1]) : i + 1 > thisM ? thisY - 1 : thisY;
      const ym = `${year}-${String(i + 1).padStart(2, "0")}`;
      return { ym, label: monthName(ym) };
    }
  }
  return { ym: thisMonth, label: "this month" };
}

const has = (q: string, re: RegExp): boolean => re.test(q);

export function plan(db: SqlDb, question: string, now: number): Plan {
  const q = question.toLowerCase();
  const { ym, label } = parseRange(question, now);
  const range = monthRangeOf(ym, label);
  const today = istDay(new Date(now).toISOString());
  const entity = findEntity(db, question);

  if (has(q, /\b(how (do|can|to|should)|can i)\b.*\b(move|count|mark|put|shift|carry)\b.*\bnext month\b/)) return { intent: "how_month_end", results: [] };
  if (has(q, /\b(due|dues|upcoming|bills? coming)\b/)) return { intent: "dues", results: [dues(db, today, 30)] };
  if (has(q, /net worth|wealth|total assets|how much (do i|am i) (have|worth)/)) return { intent: "net_worth", results: [netWorthNow(db)] };
  if (has(q, /\b(compare|versus|vs)\b|than last month/)) {
    // "compare with last month" means this month against last month; a named month is compared with the one before it.
    const cur0 = parseRange(question.replace(/\b(last|previous) month\b/gi, " "), now);
    const cur = monthRangeOf(cur0.ym, cur0.label);
    const prev = monthRangeOf(shiftMonth(cur0.ym, -1), monthName(shiftMonth(cur0.ym, -1)));
    return { intent: "compare", range: cur, results: [compareSpend(db, cur, prev)] };
  }
  if (has(q, /\b(left|remaining|remain|can i spend|savings?)\b/) && !has(q, /\bspent on\b/)) return { intent: "left", range, results: [leftToSpend(db, range)] };
  if (has(q, /\b(income|earn|earned|salary|received|credited)\b/)) return { intent: "income", range, results: [incomeTotal(db, range)] };
  if (has(q, /\b(biggest|largest|highest|top)\b.*\b(payment|payments|transaction|transactions|expense|expenses|purchase|purchases)\b/)) return { intent: "largest", range, results: [largestPayments(db, range)] };
  if (has(q, /\b(top|biggest|most)\b.*\b(merchant|merchants|shops?|payees?|places?)\b|where did .* (go|spend)/)) return { intent: "merchants", range, results: [topMerchants(db, range)] };
  if (has(q, /\b(top|biggest|most|break ?down|categories|category|where (does|did) my money go)\b/) && !entity) return { intent: "categories", range, results: [topCategories(db, range)] };
  if (has(q, /\b(list|show|which|what)\b.*\b(transactions?|payments?|paid|bought|purchases?)\b/) || has(q, /\bwhat did i (pay|buy)\b/)) return { intent: "list", range, results: [listTransactions(db, range, entity)] };
  if (has(q, /\b(spend|spent|spending|paid|pay|cost|expense|expenses|total)\b|how much/)) return { intent: "spend", range, results: [spendTotal(db, range, entity)] };
  return { intent: "unknown", results: [] };
}
