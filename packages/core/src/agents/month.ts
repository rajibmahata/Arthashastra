/**
 * month: count a payment of the last two days of a month in the next month (CR-080, decision 023).
 *
 * The bank date never changes, because statements, duplicates, balances and due dates need it. Only the month the
 * payment counts in changes. The choice is a settings row with the fixed id `month:<payment id>`, holding the first
 * instant of the month it counts in. It is not a column of the payment: an older phone refuses a record with a
 * column it does not know (decision 022).
 */
import type { SqlDb } from "../db/types";
import type { SyncEngine } from "../sync/engine";
import { COUNTS_AT_ID } from "../views/flow";
import { activityRows, monthRange, shiftMonth, type ActivityItem } from "../views/index";
import { isMonthEnd } from "../views/month-end";
import { istDay } from "./ledger";

export interface MonthEnv {
  db: SqlDb;
  engine: SyncEngine;
}

const ASKED = "month_end.asked";
/** The question about a month that ended stays this many days into the next one. */
const ASK_DAYS = 7;

const itemOf = (db: SqlDb, id: string): ActivityItem | undefined => activityRows(db, "t.deleted = 0 AND t.id = ?", [id])[0];

/** Count these payments in the month after their own. */
export async function countInNextMonth(env: MonthEnv, ids: readonly string[]): Promise<void> {
  const items = ids.map((id) => itemOf(env.db, id));
  if (!items.every((t) => t && (t.canMove || t.countsIn !== null))) throw new Error("Only a payment of the last two days of a month can count in the next one");
  for (const t of items) {
    if (!t || t.countsIn !== null) continue;
    await env.engine.upsert("settings", { id: COUNTS_AT_ID + t.id, key: COUNTS_AT_ID + t.id, value: monthRange(t.day.slice(0, 7)).to });
  }
}

/** Count these payments in their own month again. */
export async function countInOwnMonth(env: MonthEnv, ids: readonly string[]): Promise<void> {
  for (const id of ids) await env.engine.remove("settings", COUNTS_AT_ID + id);
}

function asked(db: SqlDb): { month: string; ids: string[] } {
  const row = db.all<{ value: string }>("SELECT value FROM settings WHERE deleted = 0 AND id = ?", [ASKED])[0];
  try {
    const v = JSON.parse(row?.value ?? "") as { month: string; ids: string[] };
    return { month: v.month, ids: Array.isArray(v.ids) ? v.ids : [] };
  } catch {
    return { month: "", ids: [] };
  }
}

export interface MonthEndQuestion {
  month: string;
  next: string;
  items: ActivityItem[];
}

/** The payments of the last two days of the month that is ending, or has just ended, that you were not asked about yet. */
export function monthEndQuestion(db: SqlDb, now: number): MonthEndQuestion | null {
  const today = istDay(new Date(now).toISOString());
  const month = isMonthEnd(today) ? today.slice(0, 7) : Number(today.slice(8)) <= ASK_DAYS ? shiftMonth(today.slice(0, 7), -1) : null;
  if (!month) return null;
  const { to } = monthRange(month);
  const from = new Date(Date.parse(to) - 2 * 86_400_000).toISOString();
  const before = asked(db);
  const done = new Set(before.month === month ? before.ids : []);
  const items = activityRows(db, "t.deleted = 0 AND datetime(t.occurred_at) >= datetime(?) AND datetime(t.occurred_at) < datetime(?)", [from, to]).filter((t) => t.canMove && t.countsIn === null && !done.has(t.id));
  return items.length > 0 ? { month, next: shiftMonth(month, 1), items } : null;
}

/** Answer the question: the ticked payments count in the next month, and none of these is asked about again. */
export async function answerMonthEnd(env: MonthEnv, q: MonthEndQuestion, ticked: readonly string[]): Promise<void> {
  await countInNextMonth(env, ticked);
  const before = asked(env.db);
  const ids = new Set([...(before.month === q.month ? before.ids : []), ...q.items.map((t) => t.id)]);
  await env.engine.upsert("settings", { id: ASKED, key: ASKED, value: JSON.stringify({ month: q.month, ids: [...ids].sort() }) });
}
