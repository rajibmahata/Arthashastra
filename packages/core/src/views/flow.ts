// flow: the one definition of money in, money out and money moved (decision 012, "Boundary first", step 1).
//
// Your own money is every account in the app plus any account in your own name. A payment either crosses
// that edge or it does not:
// - money in: a credit from outside. Income, whether or not it has a category yet (a salary with no label
//   is still income).
// - money out: a debit to the outside. Spend, including EMIs, loan payments, mutual funds, stocks and IPOs.
// - moved: money between your own accounts (flow own_move). Neither income nor spend.
// Refunds and reversals are left out of both, as before.
//
// Every screen that shows income or spend (Home, Activity, chat, savings, the spend graphs) uses these
// clauses, so the same month shows the same totals everywhere. Queries alias transactions as `t`.
import type { Row, SqlDb } from "../db/types";

const LIVE = "t.deleted = 0 AND t.status != 'excluded'";
const NOT_COUNTED = "COALESCE(t.flow_type, '') NOT IN ('own_move', 'refund')";

/** A credit from outside your own money: income. */
export const MONEY_IN = `${LIVE} AND t.direction = 'credit' AND ${NOT_COUNTED}`;
/** A debit to outside your own money: spend. */
export const MONEY_OUT = `${LIVE} AND t.direction = 'debit' AND ${NOT_COUNTED}`;
/** A move between your own accounts, counted once, on the sending side. */
export const MOVED = `${LIVE} AND t.direction = 'debit' AND t.flow_type = 'own_move'`;
/** Two parameters: from (inclusive) and to (exclusive). datetime() because times are stored with +05:30 or Z. */
export const IN_RANGE = "datetime(t.occurred_at) >= datetime(?) AND datetime(t.occurred_at) < datetime(?)";

export interface FlowTotals {
  incomePaise: number;
  spentPaise: number;
  movedPaise: number;
}

const sum = (db: SqlDb, clause: string, from: string, to: string): number => {
  const n = db.all<Row>(`SELECT COALESCE(sum(t.amount_paise), 0) AS n FROM transactions t WHERE ${clause} AND ${IN_RANGE}`, [from, to])[0]?.["n"];
  return typeof n === "number" ? n : 0;
};

/** Income, spend and moved between two instants. */
export function flowTotals(db: SqlDb, from: string, to: string): FlowTotals {
  return { incomePaise: sum(db, MONEY_IN, from, to), spentPaise: sum(db, MONEY_OUT, from, to), movedPaise: sum(db, MOVED, from, to) };
}
