// The payments behind a total (CR-060). Every total a screen shows can be opened here, and the payments listed always
// add up to it, because both use the clauses in views/flow.ts.
import { WANT_KEYS } from "../agents/savings";
import type { SqlDb } from "../db/types";
import { EXPENSE, IN_RANGE, INVESTED, LENT, LENT_BACK, MONEY_IN, MONEY_OUT, MOVED, MOVE_FEE, REFUNDED } from "./flow";
import { activityRows, groupOf, monthRange, type ActivityItem, type FlowGroup } from "./index";

export const TOTALS = ["left", "spent", "expenses", "invested", "income", "moved", "refunds", "wants", "lent"] as const;
export type TotalOf = (typeof TOTALS)[number];

/** A payment with no category, or no payee, as a value for `category` and `payee`. */
export const NONE = "none";

export interface TotalQuery {
  of: TotalOf;
  month: string;
  /** One IST day of the month. */
  day?: string;
  /** A category key, or NONE. */
  category?: string;
  /** A part of the bar on Home. */
  group?: FlowGroup;
  /** A payee id, or NONE. */
  payee?: string;
}

export interface TotalBehind {
  totalPaise: number;
  /** Newest first, every one of them. */
  items: ActivityItem[];
  /** The sum in steps, for the totals made of two parts. */
  parts: { label: string; paise: number; minus?: boolean }[];
  /** What is not in the total, so a payment that seems missing can be found. Only for a whole month of spend. */
  leftOut: { label: string; paise: number }[];
}

const CLAUSE: Record<TotalOf, string> = {
  left: `((${MONEY_IN}) OR (${MONEY_OUT}) OR (${REFUNDED}))`,
  spent: MONEY_OUT,
  expenses: EXPENSE,
  invested: INVESTED,
  income: MONEY_IN,
  moved: MOVED,
  refunds: REFUNDED,
  wants: MONEY_OUT,
  lent: `((${LENT}) OR (${LENT_BACK}))`,
};

const DAY_MS = 86_400_000;
const add = (rows: readonly ActivityItem[]): number => rows.reduce((a, t) => a + t.amountPaise, 0);

export function totalBehind(db: SqlDb, q: TotalQuery): TotalBehind {
  const start = q.day ? Date.parse(`${q.day}T00:00:00+05:30`) : NaN;
  const range = q.day ? { from: new Date(start).toISOString(), to: new Date(start + DAY_MS).toISOString() } : monthRange(q.month);
  const where = [CLAUSE[q.of], IN_RANGE];
  const params = [range.from, range.to];
  for (const [column, value] of [["t.category_id", q.category === undefined || q.category === NONE ? q.category : `cat:${q.category}`], ["t.counterparty_id", q.payee]] as const) {
    if (value === undefined) continue;
    where.push(value === NONE ? `${column} IS NULL` : `${column} = ?`);
    if (value !== NONE) params.push(value);
  }
  let items = activityRows(db, where.join(" AND "), params);
  if (q.of === "wants" || q.group) {
    const category = new Map(db.all<{ id: string; category_id: string | null }>(`SELECT t.id, t.category_id FROM transactions t WHERE ${MONEY_OUT} AND ${IN_RANGE}`, [range.from, range.to]).map((r) => [r.id, r.category_id]));
    items = items.filter((t) => {
      const id = category.get(t.id) ?? null;
      return (q.of !== "wants" || WANT_KEYS.has((id ?? "").replace(/^cat:/, ""))) && (!q.group || groupOf(t.flow, id) === q.group);
    });
  }
  const of = (list: ActivityItem["list"]): number => add(items.filter((t) => t.list === list));
  const narrow = q.day !== undefined || q.category !== undefined || q.group !== undefined || q.payee !== undefined;
  const expenses = of("expenses");
  const invested = of("investments");
  const refunds = of("refund");
  const lentOut = add(items.filter((t) => t.list === "lent" && t.direction === "debit"));
  const outside = (clause: string): number =>
    db.all<{ n: number }>(`SELECT COALESCE(sum(t.amount_paise), 0) AS n FROM transactions t WHERE t.deleted = 0 AND ${clause} AND ${IN_RANGE}`, [range.from, range.to])[0]?.n ?? 0;
  const fees = q.of === "moved" ? outside(MOVE_FEE) : 0;
  const parts: TotalBehind["parts"] =
    q.of === "left"
      ? [{ label: "Income", paise: of("income") }, { label: "Expenses", paise: expenses, minus: true }, { label: "Invested", paise: invested, minus: true }, ...(refunds > 0 ? [{ label: "Refunds", paise: refunds }] : [])]
      : q.of === "spent" && !narrow
        ? [{ label: "Expenses", paise: expenses }, { label: "Invested", paise: invested }]
        : q.of === "lent"
          ? [{ label: "Lent", paise: lentOut }, { label: "Came back", paise: of("lent") - lentOut, minus: true }]
          : q.of === "moved" && fees > 0
            ? [{ label: "Sent and received", paise: add(items) }, { label: "Bank fees, counted as spending", paise: fees, minus: true }]
            : [];
  const leftOut =
    q.of !== "spent" || narrow
      ? []
      : [
          { label: "Moved between your accounts", paise: outside(MOVED) - outside(MOVE_FEE) },
          { label: "Lent to people", paise: outside(LENT) },
          { label: "Refunds", paise: outside("t.status != 'excluded' AND t.flow_type = 'refund'") },
          { label: "Marked duplicates", paise: outside("t.duplicate_of IS NOT NULL AND t.direction = 'debit' AND COALESCE(t.flow_type, '') NOT IN ('own_move', 'refund')") },
          { label: "Marked as not a payment", paise: outside("t.status = 'excluded' AND t.duplicate_of IS NULL AND t.direction = 'debit'") },
        ].filter((x) => x.paise > 0);
  return { totalPaise: q.of === "left" ? of("income") - expenses - invested + refunds : q.of === "lent" ? 2 * lentOut - of("lent") : add(items) - fees, items, parts, leftOut };
}
