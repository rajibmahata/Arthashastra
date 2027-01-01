// Everything the monthly report page and its PDF show (CR-095). One place works it out, so both always agree, and every
// total uses the clauses of views/flow.ts, so they also agree with Home.
import { topMerchants, monthRangeOf } from "../chat/tools";
import { monthName } from "../chat/facts";
import type { Row, SqlDb } from "../db/types";
import { istDay } from "../agents/ledger";
import { totalBehind } from "../views/behind";
import { COUNTS_AT, IN_RANGE, INVESTED, MONEY_IN, MONEY_OUT } from "../views/flow";
import { monthRange, shiftMonth, type ActivityItem } from "../views/index";
import { categorySpend, dailySpend, NOT_LABELLED, type CategorySpend, type DailySpend } from "../views/spend";
import { recurringMonth, type MonthSection } from "../views/recurring-month";
import { monthlyReport, type MonthlyReport, type ReportLine } from "./index";

export interface TrendMonth {
  month: string;
  incomePaise: number;
  /** As on Home: investments are part of it. */
  spentPaise: number;
  investedPaise: number;
}

export interface RecurringPart {
  /** Really paid in the month. */
  paidPaise: number;
  /** Expected before the month ends, kept apart. 0 for a month that is over. */
  toComePaise: number;
  /** What was paid, the largest first. `id` opens the item on the Recurring page. */
  lines: { id: string; name: string; purpose: string; paise: number; day: string | null }[];
  /** The same by what it is for, so a shared summary needs no names. */
  purposes: { name: string; paise: number }[];
}

export interface ReportDetails extends MonthlyReport {
  /** The last day the figures cover, when the month is still running. Null for a month that is over. */
  upTo: string | null;
  /** Nothing came in and nothing went out in this month. */
  quiet: boolean;
  /** Every category, biggest first, with last month beside it. */
  categories: CategorySpend[];
  daily: DailySpend;
  /** Up to 6 months ending with this one, from the first month that has something. */
  trend: TrendMonth[];
  /** Where the income came from. */
  incomeLines: ReportLine[];
  /** The recurring cost of the month, the same as on the Recurring page (CR-096). Null when there is none. */
  recurring: { expenses: RecurringPart; investments: RecurringPart } | null;
  /** The payees that got the most, up to 10. */
  payees: ReportLine[];
  /** Every payment in the totals, oldest first. They add up to what is left. */
  payments: ActivityItem[];
}

const TREND_MONTHS = 6;
const num = (v: unknown): number => (typeof v === "number" ? v : 0);

/** Income and spend of the months up to `month`, read in one go. */
export function monthTrend(db: SqlDb, month: string, count = TREND_MONTHS): TrendMonth[] {
  const first = shiftMonth(month, 1 - count);
  const rows = db.all<Row>(
    `SELECT strftime('%Y-%m', ${COUNTS_AT}, '+330 minutes') AS ym,
            sum(CASE WHEN ${MONEY_IN} THEN t.amount_paise ELSE 0 END) AS came,
            sum(CASE WHEN ${MONEY_OUT} THEN t.amount_paise ELSE 0 END) AS went,
            sum(CASE WHEN ${INVESTED} THEN t.amount_paise ELSE 0 END) AS invested
       FROM transactions t WHERE t.deleted = 0 AND ${IN_RANGE} GROUP BY ym`,
    [monthRange(first).from, monthRange(month).to],
  );
  const found = new Map(rows.map((r) => [r["ym"], r]));
  const all = Array.from({ length: count }, (_, i) => {
    const ym = shiftMonth(first, i);
    const r = found.get(ym);
    return { month: ym, incomePaise: num(r?.["came"]), spentPaise: num(r?.["went"]), investedPaise: num(r?.["invested"]) };
  });
  const start = all.findIndex((m) => m.incomePaise > 0 || m.spentPaise > 0);
  return start < 0 ? [] : all.slice(start);
}

function incomeByCategory(db: SqlDb, month: string, incomePaise: number): ReportLine[] {
  const { from, to } = monthRange(month);
  return db
    .all<Row>(
      `SELECT t.category_id AS id, cat.name AS name, sum(t.amount_paise) AS n FROM transactions t LEFT JOIN categories cat ON cat.id = t.category_id
        WHERE ${MONEY_IN} AND ${IN_RANGE} GROUP BY t.category_id ORDER BY n DESC, name`,
      [from, to],
    )
    .map((r) => ({
      label: typeof r["name"] === "string" && r["name"] ? r["name"] : NOT_LABELLED,
      paise: num(r["n"]),
      sharePct: incomePaise > 0 ? Math.round((num(r["n"]) * 100) / incomePaise) : 0,
      key: typeof r["id"] === "string" ? r["id"].replace(/^cat:/, "") : null,
    }));
}

function recurringPart(s: MonthSection): RecurringPart {
  const lines = s.lines
    .filter((l) => l.paidPaise > 0) // the others are only still to come
    .map((l) => ({ id: l.id, name: l.name, purpose: l.purposeName, paise: l.paidPaise, day: l.last?.day ?? null }))
    .sort((a, b) => b.paise - a.paise || (a.id < b.id ? -1 : 1));
  const by = new Map<string, number>();
  for (const l of lines) by.set(l.purpose, (by.get(l.purpose) ?? 0) + l.paise);
  return { paidPaise: s.paidPaise, toComePaise: s.toComePaise, lines, purposes: [...by].map(([name, paise]) => ({ name, paise })).sort((a, b) => b.paise - a.paise) };
}

function recurringOf(db: SqlDb, month: string, now: number): ReportDetails["recurring"] {
  const r = recurringMonth(db, now, month);
  if (r.month !== month || (r.paidPaise === 0 && r.toComePaise === 0)) return null; // a month to come has none
  return { expenses: recurringPart(r.expenses), investments: recurringPart(r.investments) };
}

export function reportDetails(db: SqlDb, month: string, now: number): ReportDetails {
  const report = monthlyReport(db, month, now);
  const today = istDay(new Date(now).toISOString());
  const spent = report.home.spentPaise;
  return {
    ...report,
    upTo: today.slice(0, 7) === month ? today : null,
    quiet: spent === 0 && report.home.incomePaise === 0 && report.home.refundedPaise === 0,
    categories: categorySpend(db, month),
    daily: dailySpend(db, month, now),
    trend: monthTrend(db, month),
    incomeLines: incomeByCategory(db, month, report.home.incomePaise),
    recurring: recurringOf(db, month, now),
    payees: topMerchants(db, monthRangeOf(month, monthName(month)), 10).rows.map((m) => ({ label: m.label, paise: m.fact.value, sharePct: spent > 0 ? Math.round((m.fact.value * 100) / spent) : 0, key: m.key ?? null })),
    payments: totalBehind(db, { of: "left", month }).items.reverse(),
  };
}
