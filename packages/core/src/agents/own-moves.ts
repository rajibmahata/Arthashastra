/**
 * own-moves: money moved between two of your own accounts is balance management, not spending or income.
 *
 * A debit on one own account and a credit on another own account, for exactly the same amount, within two
 * days (docs/06 "Self transfer"), become one move: both legs get flow own_move and point at each other
 * (`paired_with`). Only a clear match is paired: if a debit could match more than one credit (or the other
 * way round) nothing is guessed: the debit goes to the review queue so you can look at it. A credit labelled as income
 * is never paired (a salary must not vanish into a move). A label you set by hand is never changed.
 * Unpairing a wrong match writes "-" on both legs, so it is never made again.
 */
import type { SqlDb, SqlValue } from "../db/types";
import type { SyncEngine } from "../sync/engine";
import { categoryId } from "./label";

const WINDOW_MS = 2 * 24 * 60 * 60 * 1000;
const SELF = "own_move.self_transfer";
export const PAIR_RULE = "own_move.pair";
export const NOT_OWN = "-";

export interface OwnMoveEnv {
  db: SqlDb;
  engine: SyncEngine;
}

export interface OwnMoveReport {
  paired: number;
  /** Debits with more than one possible match: left for you to look at. */
  ambiguous: number;
}

interface Leg {
  id: string;
  accountId: string;
  amount: number;
  at: number;
  flow: string | null;
  category: string | null;
}

type Row = Record<string, SqlValue>;

function legs(db: SqlDb, direction: "debit" | "credit"): Leg[] {
  const rows = db.all<Row>(
    `SELECT t.id, t.account_id, t.amount_paise, t.occurred_at, t.flow_type, t.category_id, t.label_source
       FROM transactions t JOIN accounts a ON a.id = t.account_id AND a.deleted = 0 AND a.is_own = 1
      WHERE t.deleted = 0 AND t.direction = ? AND t.paired_with IS NULL AND t.status != 'excluded'
        AND (t.label_source IS NOT 'user' OR t.flow_type = 'own_move')
        AND NOT (t.direction = 'credit' AND COALESCE(t.flow_type, '') = 'income')
      ORDER BY t.occurred_at, t.id`,
    [direction],
  );
  return rows.map((r) => ({
    id: String(r["id"]),
    accountId: String(r["account_id"]),
    amount: Number(r["amount_paise"]),
    at: Date.parse(String(r["occurred_at"])),
    flow: typeof r["flow_type"] === "string" ? r["flow_type"] : null,
    category: typeof r["category_id"] === "string" ? r["category_id"] : null,
  }));
}

const near = (a: Leg, b: Leg): boolean =>
  a.accountId !== b.accountId && a.amount === b.amount && Math.abs(a.at - b.at) <= WINDOW_MS && !Number.isNaN(a.at) && !Number.isNaN(b.at);

const isMove = (l: Leg): boolean => l.flow === "own_move" && l.category !== null;

/** Link a leg to the other one. A leg already labelled as an own move (card bill, wallet top up) keeps its label,
 * and the other leg takes the same label, so both legs always read the same. */
async function link(env: OwnMoveEnv, leg: Leg, other: Leg): Promise<void> {
  if (isMove(leg)) {
    await env.engine.upsert("transactions", { id: leg.id, paired_with: other.id });
    return;
  }
  await env.engine.upsert("transactions", {
    id: leg.id,
    paired_with: other.id,
    flow_type: "own_move",
    category_id: isMove(other) ? other.category : categoryId(SELF),
    rule_id: PAIR_RULE,
    confidence: 0.95,
    label_source: "rule",
    status: "auto",
  });
}

/** Pair the clear matches. Safe to run again at any time. */
export async function pairOwnMoves(env: OwnMoveEnv): Promise<OwnMoveReport> {
  const debits = legs(env.db, "debit");
  const credits = legs(env.db, "credit");
  const report: OwnMoveReport = { paired: 0, ambiguous: 0 };
  for (const d of debits) {
    const matches = credits.filter((c) => near(d, c));
    if (matches.length === 0) continue;
    const c = matches[0]!;
    if (matches.length > 1 || debits.filter((x) => near(x, c)).length > 1) {
      report.ambiguous += 1;
      const row = env.engine.get("transactions", d.id);
      if (row && row["status"] === "auto") await env.engine.upsert("transactions", { id: d.id, status: "needs_review" });
      continue;
    }
    await link(env, d, c);
    await link(env, c, d);
    report.paired += 1;
  }
  return report;
}

/** "This is not a move between my accounts": both legs go back to be labelled again, and are never paired. */
export async function unpairOwnMove(env: OwnMoveEnv, transactionId: string): Promise<void> {
  const t = env.engine.get("transactions", transactionId);
  if (!t) return;
  const other = typeof t["paired_with"] === "string" && t["paired_with"] !== NOT_OWN ? t["paired_with"] : null;
  for (const id of other ? [transactionId, other] : [transactionId]) {
    await env.engine.upsert("transactions", {
      id,
      paired_with: NOT_OWN,
      flow_type: null,
      category_id: null,
      subcategory_id: null,
      rule_id: null,
      confidence: null,
      label_source: null,
      status: "auto",
    });
  }
}
