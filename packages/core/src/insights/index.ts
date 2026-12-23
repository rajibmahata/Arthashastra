// Monthly insight report (F13, docs/05 agent 9). Built from the same numbers as the Home screen (AC13.1),
// plus a comparison with the month before. Words come from templates; no model is needed.
import type { SqlDb } from "../db/types";
import { categorySpend } from "../views/spend";
import { homeView, shiftMonth, type DueItem, type HomeView } from "../views/index";
import { istDay } from "../agents/ledger";
import { inr, monthName, shortDay } from "../chat/facts";
import { largestPayments, monthRangeOf, topMerchants, type TxnRef } from "../chat/tools";

export const MODULE = "insights" as const;

export interface ReportLine {
  label: string;
  paise: number;
  /** Share of the month's spending, whole percent. */
  sharePct: number;
  /** The category key or payee id, to open the payments behind the line. Null when there is none. */
  key: string | null;
}

export interface MonthlyReport {
  month: string;
  title: string;
  home: HomeView;
  previous: { month: string; spentPaise: number; incomePaise: number };
  /** This month minus last month. Positive: spent more. */
  spentChangePaise: number;
  spentChangePct: number | null;
  savingsRatePct: number | null;
  topCategories: ReportLine[];
  topMerchants: ReportLine[];
  largest: TxnRef[];
  dues: DueItem[];
  /** Plain sentences, in order. Every number in them is one of the fields above. */
  lines: string[];
  empty: boolean;
}

const pct = (part: number, whole: number): number => (whole > 0 ? Math.round((part * 100) / whole) : 0);

export function monthlyReport(db: SqlDb, month: string, now: number): MonthlyReport {
  const home = homeView(db, month, now);
  const prevMonth = shiftMonth(month, -1);
  const prev = homeView(db, prevMonth, now);
  const range = monthRangeOf(month, monthName(month));
  const cats = categorySpend(db, month).slice(0, 5);
  const merchants = topMerchants(db, range, 5);
  const largest = largestPayments(db, range, 3).transactions;
  const spent = home.spentPaise;
  const line = (label: string, paise: number, key: string | null): ReportLine => ({ label, paise, sharePct: pct(paise, spent), key });

  const change = spent - prev.spentPaise;
  const changePct = prev.spentPaise > 0 ? Math.round((change * 100) / prev.spentPaise) : null;
  const savings = home.incomePaise > 0 ? Math.round((home.leftPaise * 100) / home.incomePaise) : null;

  const lines: string[] = [];
  if (home.empty || (spent === 0 && home.incomePaise === 0)) {
    lines.push(`There is nothing to report for ${monthName(month)} yet.`);
  } else {
    lines.push(`In ${monthName(month)} you earned ${inr(home.incomePaise)} and spent ${inr(spent)}.`);
    if (home.incomePaise > 0) {
      lines.push(home.leftPaise >= 0 ? `You kept ${inr(home.leftPaise)}, a savings rate of ${savings}%.` : `You spent ${inr(-home.leftPaise)} more than you earned.`);
    }
    if (prev.spentPaise > 0 && change !== 0) {
      lines.push(`That is ${inr(Math.abs(change))} (${Math.abs(changePct ?? 0)}%) ${change > 0 ? "more" : "less"} than ${monthName(prevMonth)}.`);
    }
    const c = cats[0];
    if (c) lines.push(`${c.name} was your biggest category at ${inr(c.paise)}, ${pct(c.paise, spent)}% of your spending.`);
    const m = merchants.rows[0];
    if (m) lines.push(`You paid ${m.label} the most: ${inr(m.fact.value)}.`);
    const big = largest[0];
    if (big) lines.push(`Your largest payment was ${inr(big.amountPaise)} to ${big.payee} on ${shortDay(big.day)}.`);
    if (home.refundedPaise > 0) lines.push(`${inr(home.refundedPaise)} came back as refunds.`);
    if (home.groups.investments > 0) lines.push(`${inr(home.groups.investments)} went into investments.`);
    if (home.needsReview > 0) lines.push(`${home.needsReview} ${home.needsReview === 1 ? "payment still needs" : "payments still need"} a label, so these numbers may change.`);
  }
  return {
    month,
    title: `${monthName(month)} report`,
    home,
    previous: { month: prevMonth, spentPaise: prev.spentPaise, incomePaise: prev.incomePaise },
    spentChangePaise: change,
    spentChangePct: changePct,
    savingsRatePct: savings,
    topCategories: cats.map((c) => line(c.name, c.paise, c.key)),
    topMerchants: merchants.rows.map((m) => line(m.label, m.fact.value, m.key ?? null)),
    largest,
    dues: home.dues,
    lines,
    empty: home.empty,
  };
}

/** The report for the month that just ended, once the new month has started. */
export function reportMonthFor(now: number): string {
  return shiftMonth(istDay(new Date(now).toISOString()).slice(0, 7), -1);
}

