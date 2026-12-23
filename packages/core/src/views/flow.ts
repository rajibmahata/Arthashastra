// flow: the one definition of money in, money out and money moved (decision 012, "Boundary first", step 1).
//
// Your own money is every account in the app plus any account in your own name. A payment either crosses
// that edge or it does not:
// - money in: a credit from outside. Income, whether or not it has a category yet (a salary with no label
//   is still income).
// - money out: a debit to the outside. Spend, including EMIs, loan payments, mutual funds, stocks and IPOs.
// - moved: money between your own accounts (flow own_move). Neither income nor spend.
// - refund: a purchase that came back. It is not income, and not a payment, so it is on its own line, but what is left of
//   the month is income minus spend plus refunds (CR-063).
//
// Every screen that shows income or spend (Home, Activity, chat, savings, the spend graphs) uses these
// clauses, so the same month shows the same totals everywhere. Queries alias transactions as `t`.
import type { Row, SqlDb } from "../db/types";

const LIVE = "t.deleted = 0 AND t.status != 'excluded'";
const NOT_COUNTED = "COALESCE(t.flow_type, '') NOT IN ('own_move', 'refund')";

/** You said a debit is really income (CR-060): the message was read the wrong way round. Only your own label can say so,
 * a rule or the model never turns money out into money in. The bank direction stays as it was read. */
const YOU_SAID_INCOME = "(t.flow_type = 'income' AND t.label_source = 'user')";
/** A credit from outside your own money, or a debit you marked as income: income. */
export const MONEY_IN = `${LIVE} AND (t.direction = 'credit' OR COALESCE(${YOU_SAID_INCOME}, 0)) AND ${NOT_COUNTED}`;
/** A debit to outside your own money: spend. */
export const MONEY_OUT = `${LIVE} AND t.direction = 'debit' AND NOT COALESCE(${YOU_SAID_INCOME}, 0) AND ${NOT_COUNTED}`;
/** Spend split for the lists (CR-050): investments count inside spend but have their own list. */
/** Money out that is not an investment: the Expenses list. Unlabelled debits are here until you label them. */
export const EXPENSE = `${MONEY_OUT} AND COALESCE(t.flow_type, '') != 'investment'`;
/** Money out into an investment (mutual funds, stocks, PPF, FD...): the Investments list. */
export const INVESTED = `${MONEY_OUT} AND t.flow_type = 'investment'`;
/** A move between your own accounts, counted once, on the sending side. */
export const MOVED = `${LIVE} AND t.direction = 'debit' AND t.flow_type = 'own_move'`;
/** Money that came back from a purchase. */
export const REFUNDED = `${LIVE} AND t.direction = 'credit' AND t.flow_type = 'refund'`;
/** Two parameters: from (inclusive) and to (exclusive). datetime() because times are stored with +05:30 or Z. */
export const IN_RANGE = "datetime(t.occurred_at) >= datetime(?) AND datetime(t.occurred_at) < datetime(?)";

/** Which Activity list a payment shows in. The same clauses as above. */
export type ListName = "expenses" | "investments" | "income" | "own" | "refund";
export function listOf(direction: string, flow: string | null, labelSource: string | null = null): ListName {
  if (flow === "own_move") return "own";
  if (flow === "refund") return "refund";
  if (direction === "credit" || (flow === "income" && labelSource === "user")) return "income";
  return flow === "investment" ? "investments" : "expenses";
}

export interface FlowTotals {
  incomePaise: number;
  spentPaise: number;
  movedPaise: number;
  refundedPaise: number;
}

const sum = (db: SqlDb, clause: string, from: string, to: string): number => {
  const n = db.all<Row>(`SELECT COALESCE(sum(t.amount_paise), 0) AS n FROM transactions t WHERE ${clause} AND ${IN_RANGE}`, [from, to])[0]?.["n"];
  return typeof n === "number" ? n : 0;
};

/** Income, spend and moved between two instants. */
export function flowTotals(db: SqlDb, from: string, to: string): FlowTotals {
  return { incomePaise: sum(db, MONEY_IN, from, to), spentPaise: sum(db, MONEY_OUT, from, to), movedPaise: sum(db, MOVED, from, to), refundedPaise: sum(db, REFUNDED, from, to) };
}
