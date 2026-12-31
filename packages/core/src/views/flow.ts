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
// - lent: money you labelled as lent, and its return (CR-079). You will get it back, so it is neither spend nor income: it
//   has its own line and changes no total.
//
// Every screen that shows income or spend (Home, Activity, chat, savings, the spend graphs) uses these
// clauses, so the same month shows the same totals everywhere. Queries alias transactions as `t`.
import type { Row, SqlDb } from "../db/types";

const LIVE = "t.deleted = 0 AND t.status != 'excluded'";
/** The one category of money lent out or paid back. The word is yours: no rule gives it to a payment by itself. */
export const LENDING = "cat:transfer_person.lending";
const NOT_COUNTED = `COALESCE(t.flow_type, '') NOT IN ('own_move', 'refund') AND COALESCE(t.category_id, '') != '${LENDING}'`;

/** You said a debit is really income (CR-060): the message was read the wrong way round. Only your own label can say so,
 * a rule or the model never turns money out into money in. The bank direction stays as it was read. */
const YOU_SAID_INCOME = "(t.flow_type = 'income' AND t.label_source = 'user')";
/** A credit card bill that counts as spending, because the purchases on the card are not in the app (CR-081). When they
 * are, the bill is the category own_move.credit_card_bill and counts nowhere. */
export const CARD_BILL_SPENT = "cat:spending.credit_card_bill";
/** The other way round (CR-081): you said money the app read as received is spending. Only the label you gave this very
 * payment says so, so a rule for a shop never turns its refund into an expense. The bill category is only given to a credit
 * from what you said about a credit, so it always counts. */
const YOU_SAID_SPENT = `(t.direction = 'credit' AND t.flow_type = 'spending' AND (t.category_id = '${CARD_BILL_SPENT}' OR (t.label_source = 'user' AND t.rule_id = 'user.manual')))`;
export const READ_AS_RECEIVED = `COALESCE(${YOU_SAID_SPENT}, 0)`;
/** A credit from outside your own money, or a debit you marked as income: income. */
export const MONEY_IN = `${LIVE} AND ((t.direction = 'credit' AND NOT ${READ_AS_RECEIVED}) OR COALESCE(${YOU_SAID_INCOME}, 0)) AND ${NOT_COUNTED}`;
/** A debit to outside your own money, or a credit you marked as spending: spend. */
export const MONEY_OUT = `${LIVE} AND (t.direction = 'debit' OR ${READ_AS_RECEIVED}) AND NOT COALESCE(${YOU_SAID_INCOME}, 0) AND ${NOT_COUNTED}`;
/** Spend split for the lists (CR-050): investments count inside spend but have their own list. */
/** Money out that is not an investment: the Expenses list. Unlabelled debits are here until you label them. */
export const EXPENSE = `${MONEY_OUT} AND COALESCE(t.flow_type, '') != 'investment'`;
/** Money out into an investment (mutual funds, stocks, PPF, FD...): the Investments list. */
export const INVESTED = `${MONEY_OUT} AND t.flow_type = 'investment'`;
/** A move between your own accounts, counted once: on the sending side, or on the receiving side when that is all the app
 * knows of it (a move from an account that is not in the app). A sending side of the same amount that is not linked yet is
 * enough to leave the receiving one out. */
export const MOVED = `${LIVE} AND t.flow_type = 'own_move' AND (t.direction = 'debit' OR (COALESCE(t.paired_with, '-') = '-' AND NOT EXISTS (
  SELECT 1 FROM transactions o WHERE o.deleted = 0 AND o.status != 'excluded' AND o.flow_type = 'own_move' AND o.direction = 'debit' AND o.amount_paise = t.amount_paise
    AND COALESCE(o.rule_id, '') NOT LIKE 'own_move.cash%' AND COALESCE(o.paired_with, '-') = '-' AND abs(julianday(o.occurred_at) - julianday(t.occurred_at)) <= 5)))`;
/** The bank fee inside a move. It is spending, so it is taken off the money moved and counts once. */
export const MOVE_FEE = `${LIVE} AND t.source = 'move_fee'`;
/** Money lent out, and money lent that came back. */
export const LENT = `${LIVE} AND t.direction = 'debit' AND t.category_id = '${LENDING}'`;
export const LENT_BACK = `${LIVE} AND t.direction = 'credit' AND t.category_id = '${LENDING}'`;
/** Money that came back from a purchase. */
export const REFUNDED = `${LIVE} AND t.direction = 'credit' AND t.flow_type = 'refund'`;
/** The settings row that says a month-end payment counts in the next month (CR-080): this, then the payment id. */
export const COUNTS_AT_ID = "month:";
/** The first instant of the month you moved a payment to, or null. A move between own accounts always counts on its own
 * day, as in Accounts, so a choice made before it became one waits until it is a payment again. */
export const MOVED_TO = `(SELECT m.value FROM settings m WHERE m.id = '${COUNTS_AT_ID}' || t.id AND m.deleted = 0 AND COALESCE(t.flow_type, '') != 'own_move')`;
/** When a payment counts: the first instant of the month you moved it to, otherwise when it happened. */
export const COUNTS_AT = `COALESCE(${MOVED_TO}, t.occurred_at)`;
/** Two parameters: from (inclusive) and to (exclusive). datetime() because times are stored with +05:30 or Z. It keeps
 * whole seconds, so "before to" is "up to one second before to", and the time is looked up once. */
export const IN_RANGE = `datetime(${COUNTS_AT}) BETWEEN datetime(?) AND datetime(?, '-1 second')`;

/** Which Activity list a payment shows in. The same clauses as above. */
export type ListName = "expenses" | "investments" | "income" | "own" | "refund" | "lent";
export function listOf(direction: string, flow: string | null, labelSource: string | null = null, categoryId: string | null = null, ruleId: string | null = null): ListName {
  if (flow === "own_move") return "own";
  if (flow === "refund") return "refund";
  if (categoryId === LENDING) return "lent";
  if (direction === "credit" && flow === "spending" && (categoryId === CARD_BILL_SPENT || (labelSource === "user" && ruleId === "user.manual"))) return "expenses";
  if (direction === "credit" || (flow === "income" && labelSource === "user")) return "income";
  return flow === "investment" ? "investments" : "expenses";
}

export interface FlowTotals {
  incomePaise: number;
  spentPaise: number;
  movedPaise: number;
  refundedPaise: number;
  lentPaise: number;
  lentBackPaise: number;
}

const sum = (db: SqlDb, clause: string, from: string, to: string): number => {
  const n = db.all<Row>(`SELECT COALESCE(sum(t.amount_paise), 0) AS n FROM transactions t WHERE ${clause} AND ${IN_RANGE}`, [from, to])[0]?.["n"];
  return typeof n === "number" ? n : 0;
};

/** Income, spend and moved between two instants. */
export function flowTotals(db: SqlDb, from: string, to: string): FlowTotals {
  return { incomePaise: sum(db, MONEY_IN, from, to), spentPaise: sum(db, MONEY_OUT, from, to), movedPaise: sum(db, MOVED, from, to) - sum(db, MOVE_FEE, from, to), refundedPaise: sum(db, REFUNDED, from, to), lentPaise: sum(db, LENT, from, to), lentBackPaise: sum(db, LENT_BACK, from, to) };
}
