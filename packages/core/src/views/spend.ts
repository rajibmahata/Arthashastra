// Read models for the Home spending graphs (CR-024): spend per day, spend per category, one day in detail.
// "Spend" here is exactly what Home calls spent: money that left an account, not counting moves between your own
// accounts, refunds or lines you excluded. So the bars always add up to the month total on Home.
import { payeeWords } from "./payee";
import type { Row, SqlDb } from "../db/types";
import { istDay } from "../agents/ledger";
import { monthOf, monthRange, shiftMonth } from "./index";
import { COUNTS_AT, IN_RANGE, MONEY_OUT } from "./flow";

const DAY_MS = 86_400_000;
export const NOT_LABELLED = "Not labelled yet";

const SPEND = MONEY_OUT;

const num = (v: unknown): number => (typeof v === "number" ? v : 0);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

export interface Line {
  id: string;
  flow: string | null;
  counterpartyId: string | null;
  day: string;
  /** The day it counts on: its own, or the 1st of the month it was moved to. */
  countsOn: string;
  time: string;
  paise: number;
  categoryId: string | null;
  categoryName: string;
  payee: string;
  accountLast4: string | null;
}

export function lines(db: SqlDb, from: string, to: string): Line[] {
  return db
    .all<Row>(
      `SELECT t.id, t.flow_type, t.counterparty_id, t.occurred_at, ${COUNTS_AT} AS counts_at, t.amount_paise, t.category_id, cat.name AS cat, c.alias AS calias, c.name AS cname, a.last4 AS last4, t.mode AS mode, t.source AS source
         FROM transactions t
         LEFT JOIN categories cat ON cat.id = t.category_id
         LEFT JOIN counterparties c ON c.id = t.counterparty_id
         LEFT JOIN accounts a ON a.id = t.account_id
        WHERE ${SPEND} AND ${IN_RANGE}
        ORDER BY t.occurred_at, t.id`,
      [from, to],
    )
    .map((r) => {
      const at = str(r["occurred_at"]);
      return {
        id: str(r["id"]),
        flow: typeof r["flow_type"] === "string" ? r["flow_type"] : null,
        counterpartyId: typeof r["counterparty_id"] === "string" ? r["counterparty_id"] : null,
        day: istDay(at),
        countsOn: istDay(str(r["counts_at"])),
        time: new Date(Date.parse(at) + 330 * 60_000).toISOString().slice(11, 16),
        paise: num(r["amount_paise"]),
        categoryId: typeof r["category_id"] === "string" ? r["category_id"] : null,
        categoryName: str(r["cat"]) || NOT_LABELLED,
        payee: payeeWords(r),
        accountLast4: typeof r["last4"] === "string" ? r["last4"] : null,
      };
    });
}

export interface DaySpend {
  day: string;
  dayOfMonth: number;
  paise: number;
  count: number;
}

export interface DailySpend {
  month: string;
  /** One entry for every day of the month, zero where nothing was spent. */
  days: DaySpend[];
  totalPaise: number;
  /** Per day gone: so far this month, or the whole month for a past one. */
  averagePaise: number;
  peakDay: string | null;
}

export function dailySpend(db: SqlDb, month: string, now: number): DailySpend {
  const { from, to } = monthRange(month);
  const length = Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
  const days: DaySpend[] = Array.from({ length }, (_, i) => ({ day: `${month}-${String(i + 1).padStart(2, "0")}`, dayOfMonth: i + 1, paise: 0, count: 0 }));
  for (const l of lines(db, from, to)) {
    const d = days[Number(l.countsOn.slice(8)) - 1];
    if (d) {
      d.paise += l.paise;
      d.count += 1;
    }
  }
  const totalPaise = days.reduce((a, d) => a + d.paise, 0);
  const thisMonth = month === monthOf(new Date(now).toISOString());
  const gone = thisMonth ? Math.max(1, Number(istDay(new Date(now).toISOString()).slice(8))) : length;
  let peak: DaySpend | null = null;
  for (const d of days) if (d.paise > 0 && (peak === null || d.paise > peak.paise)) peak = d;
  return { month, days, totalPaise, averagePaise: Math.round(totalPaise / gone), peakDay: peak?.day ?? null };
}

export interface CategorySpend {
  key: string | null;
  name: string;
  paise: number;
  count: number;
  previousPaise: number;
  /** Whole percent against last month, or null when there was nothing last month. */
  changePct: number | null;
}

export function categorySpend(db: SqlDb, month: string): CategorySpend[] {
  const total = (m: string): Map<string, { key: string | null; name: string; paise: number; count: number }> => {
    const { from, to } = monthRange(m);
    const out = new Map<string, { key: string | null; name: string; paise: number; count: number }>();
    for (const l of lines(db, from, to)) {
      const k = l.categoryId ?? "";
      const e = out.get(k) ?? { key: l.categoryId === null ? null : l.categoryId.replace(/^cat:/, ""), name: l.categoryName, paise: 0, count: 0 };
      e.paise += l.paise;
      e.count += 1;
      out.set(k, e);
    }
    return out;
  };
  const now = total(month);
  const before = total(shiftMonth(month, -1));
  return [...now.entries()]
    .map(([k, e]) => {
      const previousPaise = before.get(k)?.paise ?? 0;
      return { ...e, previousPaise, changePct: previousPaise > 0 ? Math.round(((e.paise - previousPaise) / previousPaise) * 100) : null };
    })
    .sort((a, b) => b.paise - a.paise || a.name.localeCompare(b.name));
}

export interface DayItem {
  id: string;
  payee: string;
  categoryLabel: string;
  time: string;
  amountPaise: number;
  accountLast4: string | null;
}

export interface DayDetail {
  day: string;
  totalPaise: number;
  items: DayItem[];
  categories: { name: string; paise: number }[];
}

export function dayDetail(db: SqlDb, day: string): DayDetail {
  const from = new Date(Date.parse(`${day}T00:00:00+05:30`)).toISOString();
  const to = new Date(Date.parse(`${day}T00:00:00+05:30`) + DAY_MS).toISOString();
  const all = lines(db, from, to);
  const split = new Map<string, number>();
  for (const l of all) split.set(l.categoryName, (split.get(l.categoryName) ?? 0) + l.paise);
  return {
    day,
    totalPaise: all.reduce((a, l) => a + l.paise, 0),
    items: all.map((l) => ({ id: l.id, payee: l.payee, categoryLabel: l.categoryName, time: l.time, amountPaise: l.paise, accountLast4: l.accountLast4 })),
    categories: [...split.entries()].map(([name, paise]) => ({ name, paise })).sort((a, b) => b.paise - a.paise || a.name.localeCompare(b.name)),
  };
}

export interface CategoryDetail {
  key: string | null;
  name: string;
  totalPaise: number;
  items: (DayItem & { day: string })[];
}

/** Every payment of one category in a month, newest first (key null: the ones not labelled yet). */
export function categoryDetail(db: SqlDb, month: string, key: string | null): CategoryDetail {
  const { from, to } = monthRange(month);
  const id = key === null ? null : `cat:${key}`;
  const all = lines(db, from, to).filter((l) => l.categoryId === id);
  return {
    key,
    name: all[0]?.categoryName ?? (key === null ? NOT_LABELLED : key),
    totalPaise: all.reduce((a, l) => a + l.paise, 0),
    items: all
      .map((l) => ({ id: l.id, day: l.day, payee: l.payee, categoryLabel: l.categoryName, time: l.time, amountPaise: l.paise, accountLast4: l.accountLast4 }))
      .reverse(),
  };
}
