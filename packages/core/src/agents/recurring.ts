/**
 * recurring: finds payments that repeat and when the next one is due (docs/05 agent 6; AC9.x).
 *
 * A series needs three payments to the same payee at a steady interval (weekly, monthly,
 * quarterly or yearly) with amounts of the same size. When the amount of the latest payment
 * differs from the steady ones, the series stays and a price-change alert is raised (AC9.2).
 * A series that has missed two intervals is marked inactive.
 */
import type { SqlDb, SqlValue } from "../db/types";
import type { SyncEngine } from "../sync/engine";
import { raiseAlert } from "./alerts";
import { addDays, addMonths, dayDiff, median } from "./days";
import { istDay } from "./ledger";

export interface RecurringEnv {
  db: SqlDb;
  engine: SyncEngine;
}

type Row = Record<string, SqlValue>;

interface Interval {
  name: "weekly" | "monthly" | "quarterly" | "yearly";
  length: number;
  min: number;
  max: number;
  next(day: string): string;
}

const INTERVALS: Interval[] = [
  { name: "weekly", length: 7, min: 6, max: 8, next: (d) => addDays(d, 7) },
  { name: "monthly", length: 30, min: 26, max: 35, next: (d) => addMonths(d, 1) },
  { name: "quarterly", length: 91, min: 85, max: 97, next: (d) => addMonths(d, 3) },
  { name: "yearly", length: 365, min: 350, max: 380, next: (d) => addMonths(d, 12) },
];

export const SAME_AMOUNT_PCT = 5;
export const MIN_PAYMENTS = 3;
const SPREAD = 0.5; // the last amounts stay within half of their median

const near = (a: number, b: number, pct: number): boolean => Math.abs(a - b) <= (Math.max(a, b) * pct) / 100;

function kindOf(rows: Row[]): string {
  const last = rows[rows.length - 1]!;
  if (last["direction"] === "credit") return "income";
  const flow = String(last["flow_type"] ?? "");
  if (flow === "emi") return "emi";
  if (last["category_id"] === "cat:spending.subscriptions") return "subscription";
  return "bill";
}

export interface RecurringReport {
  series: number;
  created: number;
  priceChanges: number;
}

/** Detect and update series from the transactions. Safe to run every day. */
export async function detectRecurring(env: RecurringEnv, now: number): Promise<RecurringReport> {
  const today = istDay(new Date(now).toISOString());
  const report: RecurringReport = { series: 0, created: 0, priceChanges: 0 };
  const rows = env.db.all<Row>(
    `SELECT * FROM transactions WHERE deleted = 0 AND counterparty_id IS NOT NULL AND status != 'excluded'
       AND (flow_type IS NULL OR flow_type NOT IN ('own_move','refund','transfer_person'))
     ORDER BY counterparty_id, direction, occurred_at, id`,
  );
  const groups = new Map<string, Row[]>();
  for (const r of rows) {
    const key = `${String(r["counterparty_id"])}|${String(r["direction"])}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  for (const [key, all] of groups) {
    // one payment a day at most: a statement line and an SMS of one payment are already merged
    const list = all.filter((r, i) => i === 0 || istDay(String(r["occurred_at"])) !== istDay(String(all[i - 1]!["occurred_at"])));
    if (list.length < MIN_PAYMENTS) continue;
    const days = list.map((r) => istDay(String(r["occurred_at"])));
    const gaps = days.slice(1).map((d, i) => dayDiff(d, days[i]!));
    const interval = INTERVALS.find((iv) => gaps.slice(-2).every((g) => g >= iv.min && g <= iv.max));
    if (!interval) continue;
    const recent = list.slice(-MIN_PAYMENTS);
    const amounts = recent.map((r) => Number(r["amount_paise"]));
    const mid = median(amounts);
    if (!amounts.every((a) => Math.abs(a - mid) <= mid * SPREAD)) continue;

    const last = list[list.length - 1]!;
    const prev = list[list.length - 2]!;
    const before = list[list.length - 3]!;
    const lastAmount = Number(last["amount_paise"]);
    const steady = near(Number(prev["amount_paise"]), Number(before["amount_paise"]), SAME_AMOUNT_PCT);
    const changed = steady && !near(lastAmount, Number(prev["amount_paise"]), SAME_AMOUNT_PCT);
    const lastDay = days[days.length - 1]!;
    const counterparty = key.split("|")[0]!;

    const credit = last["direction"] === "credit" ? 1 : 0;
    const existing = env.db.all<Row>(
      "SELECT * FROM recurring_series WHERE deleted = 0 AND counterparty_id = ? AND interval = ? AND (kind = 'income') = ? LIMIT 1",
      [counterparty, interval.name, credit],
    )[0];
    const next = interval.next(lastDay);
    const overdue = dayDiff(today, lastDay) > 2 * interval.length; // two intervals missed
    const seriesId = await env.engine.upsert("recurring_series", {
      ...(existing ? { id: String(existing["id"]) } : {}),
      counterparty_id: counterparty,
      kind: kindOf(list),
      interval: interval.name,
      amount_typical_paise: Math.round(changed ? lastAmount : mid),
      tolerance_pct: SAME_AMOUNT_PCT,
      day_of_period: Number(lastDay.slice(8, 10)),
      next_due_on: next,
      last_seen_on: lastDay,
      active: overdue ? 0 : 1,
    });
    if (!existing) report.created += 1;
    report.series += 1;
    for (const r of list) {
      if (r["recurring_id"] !== seriesId) await env.engine.upsert("transactions", { id: String(r["id"]), recurring_id: seriesId });
    }
    if (changed) {
      const raised = await raiseAlert(env, {
        key: `price_change:${seriesId}:${String(last["id"])}`,
        kind: "price_change",
        refTable: "recurring_series",
        refId: seriesId,
        dueAt: new Date(now).toISOString(),
        payload: { series_id: seriesId, old_paise: Number(prev["amount_paise"]), new_paise: lastAmount },
      });
      if (raised) report.priceChanges += 1;
    }
  }
  return report;
}

/** The kind of active series a payee belongs to, for the recurrence rule layer. */
export function recurringKindOf(db: SqlDb, counterpartyId: string): string | null {
  return db.all<{ kind: string }>("SELECT kind FROM recurring_series WHERE deleted = 0 AND active = 1 AND counterparty_id = ? LIMIT 1", [counterpartyId])[0]?.kind ?? null;
}
