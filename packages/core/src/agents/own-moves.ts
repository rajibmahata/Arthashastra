/**
 * own-moves: money moved between two of your own accounts is balance management, not spending or income.
 *
 * First the same reference number (UTR or RRN) on two of your accounts within 5 days: the strongest proof, even when other
 * equal amounts exist. Then a debit on one own account and a credit on another own account, for exactly the same amount, within two
 * days, or four when a weekend lies between (docs/06 "Self transfer"), become one move: both legs get flow own_move and point at each other
 * (`paired_with`). Only a clear match is paired: if a debit could match more than one credit (or the other
 * way round) nothing is guessed: the debit goes to the review queue so you can look at it. A credit labelled as income
 * is never paired (a salary must not vanish into a move). A label you set by hand is never changed.
 * Unpairing a wrong match writes "-" on both legs, so it is never made again.
 */
import type { SqlDb, SqlValue } from "../db/types";
import type { SyncEngine } from "../sync/engine";
import { categoryId } from "./label";

const DAY_MS = 24 * 60 * 60 * 1000;
const WINDOW_MS = 2 * DAY_MS;
const WEEKEND_WINDOW_MS = 4 * DAY_MS;
const REF_WINDOW_MS = 5 * DAY_MS;
const SELF = "own_move.self_transfer";
export const PAIR_RULE = "own_move.pair";
export const REF_RULE = "own_move.reference";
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
  ref: string | null;
}

type Row = Record<string, SqlValue>;

function legs(db: SqlDb, direction: "debit" | "credit"): Leg[] {
  const rows = db.all<Row>(
    `SELECT t.id, t.account_id, t.amount_paise, t.occurred_at, t.flow_type, t.category_id, t.label_source, t.ref_no
       FROM transactions t JOIN accounts a ON a.id = t.account_id AND a.deleted = 0 AND a.is_own = 1
      WHERE t.deleted = 0 AND t.direction = ? AND t.paired_with IS NULL AND t.status != 'excluded'
        AND (t.label_source IS NOT 'user' OR t.flow_type = 'own_move')
        AND NOT (t.direction = 'credit' AND COALESCE(t.flow_type, '') = 'income' AND NOT (t.label_source = 'ml' AND t.category_id != 'cat:income.salary'))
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
    ref: typeof r["ref_no"] === "string" && r["ref_no"] ? r["ref_no"].toUpperCase() : null,
  }));
}

/** A Saturday or Sunday (India time) after the first and up to the second. NEFT and cheques wait for the next working day. */
function weekendBetween(a: number, b: number): boolean {
  const IST = 5.5 * 60 * 60 * 1000;
  const last = Math.floor((Math.max(a, b) + IST) / DAY_MS);
  for (let day = Math.floor((Math.min(a, b) + IST) / DAY_MS); day <= last; day++) if ([0, 6].includes(new Date(day * DAY_MS).getUTCDay())) return true;
  return false;
}

/** Debits and credits are of the same amount already (they come from one group). */
function near(a: Leg, b: Leg): boolean {
  const gap = Math.abs(a.at - b.at);
  return a.accountId !== b.accountId && (gap <= WINDOW_MS || (gap <= WEEKEND_WINDOW_MS && weekendBetween(a.at, b.at)));
}

function byAmount(all: Leg[]): Map<number, Leg[]> {
  const out = new Map<number, Leg[]>();
  for (const l of all) if (!Number.isNaN(l.at)) out.set(l.amount, [...(out.get(l.amount) ?? []), l]);
  return out;
}

const isMove = (l: Leg): boolean => l.flow === "own_move" && l.category !== null;

/** Link a leg to the other one. A leg already labelled as an own move (card bill, wallet top up) keeps its label,
 * and the other leg takes the same label, so both legs always read the same. */
async function link(env: OwnMoveEnv, leg: Leg, other: Leg, rule: string, confidence: number): Promise<void> {
  if (isMove(leg)) {
    await env.engine.upsert("transactions", { id: leg.id, paired_with: other.id });
    return;
  }
  await env.engine.upsert("transactions", {
    id: leg.id,
    paired_with: other.id,
    flow_type: "own_move",
    category_id: isMove(other) ? other.category : categoryId(SELF),
    rule_id: rule,
    confidence,
    label_source: "rule",
    status: "auto",
  });
}

/** Pair the clear matches. Safe to run again at any time. */
export async function pairOwnMoves(env: OwnMoveEnv): Promise<OwnMoveReport> {
  const all = legs(env.db, "debit");
  const allDebits = byAmount(all);
  const allCredits = byAmount(legs(env.db, "credit"));
  const report: OwnMoveReport = { paired: 0, ambiguous: 0 };
  const done = new Set<string>();
  const pair = async (d: Leg, c: Leg, rule: string, confidence: number): Promise<void> => {
    await link(env, d, c, rule, confidence);
    await link(env, c, d, rule, confidence);
    done.add(d.id).add(c.id);
    report.paired += 1;
  };
  for (const d of all) {
    if (d.ref === null) continue;
    const same = (allCredits.get(d.amount) ?? []).filter((c) => !done.has(c.id) && c.ref === d.ref && c.accountId !== d.accountId && Math.abs(c.at - d.at) <= REF_WINDOW_MS);
    if (same.length === 1) await pair(d, same[0]!, REF_RULE, 0.99);
  }
  for (const d of all) {
    if (done.has(d.id)) continue;
    const matches = (allCredits.get(d.amount) ?? []).filter((c) => !done.has(c.id) && near(d, c));
    if (matches.length === 0) continue;
    const c = matches[0]!;
    if (matches.length > 1 || (allDebits.get(d.amount) ?? []).filter((x) => !done.has(x.id) && near(x, c)).length > 1) {
      report.ambiguous += 1;
      const row = env.engine.get("transactions", d.id);
      if (row && row["status"] === "auto") await env.engine.upsert("transactions", { id: d.id, status: "needs_review" });
      continue;
    }
    await pair(d, c, PAIR_RULE, 0.95);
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
