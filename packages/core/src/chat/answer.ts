// Composes the answer text from tool results only, then checks that every number in it is a tool fact (AC14.2).
import type { SqlDb } from "../db/types";
import { inr, monthName, shortDay, show, ungrounded, type Fact } from "./facts";
import { plan } from "./router";
import type { ToolResult, TxnRef } from "./tools";

export interface ChatAnswer {
  question: string;
  intent: string;
  text: string;
  /** What the answer was based on, so the screen can show it. */
  results: ToolResult[];
  transactions: TxnRef[];
  suggestions: string[];
}

export const SUGGESTIONS = ["How much did I spend this month?", "What are my top categories last month?", "What bills are due soon?"];

const WHEN = (label: string): string => (label === "this month" ? "this month" : `in ${label}`);

function txnLine(t: TxnRef): string {
  return `${t.payee}, ${inr(t.amountPaise)}, ${shortDay(t.day)}`;
}

function facts(r: ToolResult): Fact[] {
  return [...Object.values(r.facts), ...r.rows.map((x) => x.fact), ...r.transactions.map((t) => ({ kind: "paise" as const, value: t.amountPaise })), ...(r.extras ?? [])];
}

function compose(intent: string, rs: ToolResult[]): string {
  const r = rs[0];
  if (!r) return "";
  const f = r.facts;
  const range = String(r.params["range"] ?? "this month");
  const lines = r.transactions.length ? `\n${r.transactions.map((t) => `- ${txnLine(t)}`).join("\n")}` : "";
  switch (intent) {
    case "spend": {
      const who = r.params["entity"] ? ` on ${String(r.params["entity"])}` : "";
      if (f["count"]!.value === 0) return `I found no spending${who} ${WHEN(range)}.`;
      return `You spent ${show(f["total"]!)}${who} ${WHEN(range)}, across ${show(f["count"]!)} ${f["count"]!.value === 1 ? "payment" : "payments"}.${lines ? `\nThe biggest:${lines}` : ""}`;
    }
    case "income":
      if (f["count"]!.value === 0) return `I found no income ${WHEN(range)}.`;
      return `Your income ${WHEN(range)} was ${show(f["total"]!)}, from ${show(f["count"]!)} ${f["count"]!.value === 1 ? "credit" : "credits"}.${lines}`;
    case "left": {
      const left = f["left"]!;
      const back = f["refunds"]!.value > 0 ? ` and got ${show(f["refunds"]!)} back in refunds` : "";
      return left.value >= 0
        ? `Income ${WHEN(range)} is ${show(f["income"]!)} and you spent ${show(f["spent"]!)}${back}, so ${show(left)} is left.`
        : `Income ${WHEN(range)} is ${show(f["income"]!)} and you spent ${show(f["spent"]!)}${back}, which is ${show({ kind: "paise", value: Math.abs(left.value) })} more than you earned.`;
    }
    case "categories":
      if (!r.rows.length) return `I found no spending ${WHEN(range)}.`;
      return `Where your money went ${WHEN(range)} (total ${show(f["total"]!)}):\n${r.rows.map((x) => `- ${x.label}: ${show(x.fact)}`).join("\n")}`;
    case "merchants":
      if (!r.rows.length) return `I found no spending ${WHEN(range)}.`;
      return `Your top payees ${WHEN(range)}:\n${r.rows.map((x) => `- ${x.label}: ${show(x.fact)}`).join("\n")}`;
    case "largest":
      if (!r.transactions.length) return `I found no spending ${WHEN(range)}.`;
      return `Your largest payments ${WHEN(range)}:${lines}`;
    case "list":
      if (f["count"]!.value === 0) return `I found no transactions ${WHEN(range)}.`;
      return `${show(f["count"]!)} ${f["count"]!.value === 1 ? "transaction" : "transactions"} ${WHEN(range)}. The latest:${lines}`;
    case "dues":
      if (f["count"]!.value === 0) return "Nothing is due in the next 30 days.";
      return `${show(f["count"]!)} ${f["count"]!.value === 1 ? "payment is" : "payments are"} due in the next 30 days, ${show(f["total"]!)} in all:\n${r.rows.map((x) => `- ${x.label}: ${x.fact.value > 0 ? show(x.fact) : "amount not known"}`).join("\n")}`;
    case "net_worth":
      return `Your holdings and balances come to ${show(f["total"]!)}. Loans and card dues are ${show(f["loans"]!)}, so the net is ${show(f["net"]!)}.`;
    case "compare": {
      const a = f["a"]!.value;
      const b = f["b"]!.value;
      const A = String(r.params["a"]);
      const B = String(r.params["b"]);
      if (a === b) return `You spent ${show(f["a"]!)} in both ${A} and ${B}.`;
      return `You spent ${show(f["a"]!)} ${WHEN(A)} and ${show(f["b"]!)} in ${B}: ${show(f["diff"]!)} ${a > b ? "more" : "less"}.`;
    }
    default:
      return "";
  }
}

export const UNKNOWN = "I can answer questions about your spending, income, bills due, what is left to spend and your net worth. Try one of the questions below.";

const MONTH_END = `A payment of the last two days of a month can count in the next month:
- In Activity, tap the small button under the amount, such as Move to Jan. Tap it again to move it back.
- Or tap the payment and choose the month under Count it in.
- At the month end, Activity also shows a card where you tick several and move them together.
The bank date and your balances stay the same.`;

/** The answer, built only from tool results. If a number could not be traced to a tool result the answer is replaced. */
export function answer(db: SqlDb, question: string, now: number): ChatAnswer {
  const p = plan(db, question, now);
  const base = { question, intent: p.intent, results: p.results, transactions: p.results.flatMap((r) => r.transactions), suggestions: SUGGESTIONS };
  if (p.intent === "unknown") return { ...base, text: UNKNOWN };
  if (p.intent === "how_month_end") return { ...base, text: MONTH_END }; // no number from your data in it
  const text = compose(p.intent, p.results);
  const all = p.results.flatMap(facts);
  const labels = p.results.flatMap((r) => [...r.transactions.map((t) => t.payee), ...r.rows.map((x) => x.label.replace(/ \((?:today|in \d+ days?|\d+ days? overdue)\)$/, "")), ...(typeof r.params["entity"] === "string" ? [r.params["entity"]] : [])]);
  if (ungrounded(text, all, labels).length > 0) return { ...base, text: "I could not check that answer against your data, so I am not showing it. Try asking in another way." };
  return { ...base, text };
}

export { monthName };
