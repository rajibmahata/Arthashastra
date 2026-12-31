/**
 * cash: money spent in cash, and the cash you took out of an ATM (docs/decisions/010).
 *
 * A cash expense is a normal debit on a wallet account called Cash, labelled by you (rule user.manual). It never
 * joins a bank message or statement line, because it sits on its own account and carries no reference.
 *
 * ATM withdrawals and cash expenses would count the same rupees twice, so there is one switch, "cash.track":
 *   off (default)  an ATM withdrawal is spending (category cash), as before
 *   on             an ATM withdrawal is a move into Cash in hand (own_move), and what you spend from it is the spending.
 *                  Cash you put into the bank is a move out of Cash in hand, not income (CR-079)
 * Turning it on or off changes only withdrawals the app labelled itself; one you labelled by hand stays as you set it.
 */
import { sha256Hex } from "../crypto/index";
import type { SqlDb } from "../db/types";
import type { SyncEngine } from "../sync/engine";
import { categoryId, ensureCategories } from "./label";
import { istDay } from "./ledger";

export interface CashEnv {
  db: SqlDb;
  engine: SyncEngine;
}

export const CASH_INSTITUTION = "Cash";
export const CASH_RULE = "user.manual";
export const WITHDRAWAL_RULE = "own_move.cash_withdrawal";
export const DEPOSIT_RULE = "own_move.cash_deposit";
const DEPOSIT = /\b(CASH[ -]*(DEP(OSIT)?|DEPOSITED|RECD|RECYCLER)|CDM|BY CASH|CASH BY SELF)\b/;
const TRACK = "cash.track";
export const MAX_CASH_PAISE = 10_000_000_00; // Rs 1 crore in one entry is a typing mistake
const WALLET_TOP_UP = "own_move.wallet_top_up";
const SPENDING_CASH = "spending.cash";

/** "1,250.50" or "₹ 80" to whole paise, or null when it is not a clean amount (no more than 2 decimals). */
export function parseRupeesToPaise(text: string): number | null {
  const clean = text.replace(/[₹\s,]/g, "").replace(/^rs\.?/i, "");
  const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(clean);
  if (!m) return null;
  const paise = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0") || "0");
  return paise > 0 && paise <= MAX_CASH_PAISE ? paise : null;
}

/** 31 February parses as 3 March: only a day that reads back the same is a day. */
const isRealDay = (day: string): boolean => {
  const ms = Date.parse(`${day}T00:00:00Z`);
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === day;
};

function setting(db: SqlDb, key: string): { id: string; value: string } | undefined {
  return db.all<{ id: string; value: string }>("SELECT id, value FROM settings WHERE deleted = 0 AND key = ?", [key])[0];
}

export const cashTracking = (db: SqlDb): boolean => setting(db, TRACK)?.value === "1";

/** The Cash wallet account: found, or added the first time. */
export async function cashAccount(env: CashEnv): Promise<string> {
  const found = env.db.all<{ id: string }>(
    "SELECT id FROM accounts WHERE deleted = 0 AND kind = 'wallet' AND institution = ? AND source = 'manual' ORDER BY id LIMIT 1",
    [CASH_INSTITUTION],
  )[0];
  if (found) return found.id;
  return env.engine.upsert("accounts", { kind: "wallet", institution: CASH_INSTITUTION, is_own: 1, source: "manual", needs_review: 0 });
}

export interface CashExpenseInput {
  amountPaise: number;
  /** A spending category key, such as spending.groceries. */
  categoryKey: string;
  /** The day in India, YYYY-MM-DD. */
  day: string;
  note?: string;
  payee?: string;
  /** One value per form: a double tap or a retry with the same key makes one entry. */
  key: string;
}

export interface CashExpenseResult {
  id: string;
  created: boolean;
}

/** Record one cash expense. Safe to repeat with the same key. */
export async function addCashExpense(env: CashEnv, input: CashExpenseInput, now: number): Promise<CashExpenseResult> {
  if (!Number.isInteger(input.amountPaise) || input.amountPaise <= 0 || input.amountPaise > MAX_CASH_PAISE) throw new Error("Enter an amount above zero");
  if (!input.categoryKey.startsWith("spending.")) throw new Error("Choose what the money was spent on");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.day) || !isRealDay(input.day)) throw new Error("That day does not exist. Check the date");
  const today = istDay(new Date(now).toISOString());
  if (input.day > today) throw new Error("The day cannot be in the future");
  if (input.key.length < 8) throw new Error("Missing form key");
  const hash = await sha256Hex(`cash\n${input.key}`);
  const known = env.db.all<{ id: string }>("SELECT id FROM transactions WHERE source_hash = ? LIMIT 1", [hash])[0];
  if (known) return { id: known.id, created: false };
  await ensureCategories(env);
  const account = await cashAccount(env);
  // Today keeps the real time, an earlier day is noon: cash has no time of day.
  const at = input.day === today ? new Date(now).toISOString() : `${input.day}T12:00:00+05:30`;
  const name = input.payee?.trim();
  const counterparty = name
    ? await env.engine.upsert("counterparties", { kind: "merchant", name, normalized: name.toUpperCase().split(/\s+/).filter(Boolean).join(" ") })
    : null;
  const id = await env.engine.upsert("transactions", {
    account_id: account,
    counterparty_id: counterparty,
    occurred_at: at,
    amount_paise: input.amountPaise,
    direction: "debit",
    mode: "cash",
    ref_no: null,
    balance_after_paise: null,
    category_id: categoryId(input.categoryKey),
    flow_type: "spending",
    confidence: 1,
    rule_id: CASH_RULE,
    label_source: "user",
    status: "confirmed",
    source: "manual",
    source_hash: hash,
    codes: "[]",
    notes: input.note?.trim() ? input.note.trim().slice(0, 200) : null,
  });
  return { id, created: true };
}

/** Make ATM withdrawals the app labelled follow the switch. Returns how many it changed. */
export async function applyCashTracking(env: CashEnv): Promise<number> {
  const on = cashTracking(env.db);
  let changed = 0;
  if (on) {
    await ensureCategories(env);
    const rows = env.db.all<{ id: string }>(
      `SELECT id FROM transactions WHERE deleted = 0 AND direction = 'debit' AND status != 'excluded'
          AND (mode = 'atm' OR category_id = ?) AND COALESCE(label_source, '') != 'user'
          AND COALESCE(rule_id, '') != ? AND COALESCE(flow_type, '') != 'own_move'`,
      [categoryId(SPENDING_CASH), WITHDRAWAL_RULE],
    );
    for (const r of rows) {
      await env.engine.upsert("transactions", {
        id: r.id,
        category_id: categoryId(WALLET_TOP_UP),
        flow_type: "own_move",
        confidence: 1,
        rule_id: WITHDRAWAL_RULE,
        label_source: "rule",
        status: "auto",
      });
      changed += 1;
    }
    changed += await labelDeposits(env);
  } else {
    const rows = env.db.all<{ id: string }>("SELECT id FROM transactions WHERE deleted = 0 AND rule_id = ?", [WITHDRAWAL_RULE]);
    for (const r of rows) {
      await env.engine.upsert("transactions", {
        id: r.id,
        category_id: categoryId(SPENDING_CASH),
        flow_type: "spending",
        confidence: 0.9,
        rule_id: "spending.cash.atm",
        label_source: "rule",
        status: "auto",
      });
      changed += 1;
    }
  }
  if (!on) {
    for (const r of env.db.all<{ id: string }>("SELECT id FROM transactions WHERE deleted = 0 AND rule_id = ?", [DEPOSIT_RULE])) {
      await env.engine.upsert("transactions", { id: r.id, category_id: null, flow_type: null, confidence: null, rule_id: null, label_source: null, status: "auto" });
      changed += 1;
    }
  }
  return changed;
}

/** Cash put into a bank account of yours. */
async function labelDeposits(env: CashEnv): Promise<number> {
  const rows = env.db.all<{ id: string; mode: string | null; name: string | null }>(
    `SELECT t.id, t.mode, c.normalized AS name FROM transactions t JOIN accounts a ON a.id = t.account_id AND a.deleted = 0 AND a.kind = 'bank'
       LEFT JOIN counterparties c ON c.id = t.counterparty_id
      WHERE t.deleted = 0 AND t.direction = 'credit' AND t.status != 'excluded' AND t.paired_with IS NULL
        AND COALESCE(t.label_source, '') != 'user' AND COALESCE(t.flow_type, '') NOT IN ('own_move', 'refund')`,
  );
  let n = 0;
  for (const r of rows) {
    if (r.mode !== "cash" && !DEPOSIT.test(r.name ?? "")) continue;
    await env.engine.upsert("transactions", { id: r.id, category_id: categoryId("own_move.self_transfer"), flow_type: "own_move", confidence: 0.95, rule_id: DEPOSIT_RULE, label_source: "rule", status: "auto" });
    n += 1;
  }
  return n;
}

/** Switch cash tracking on or off and apply it to the withdrawals already there. */
export async function setCashTracking(env: CashEnv, on: boolean): Promise<number> {
  const row = setting(env.db, TRACK);
  await env.engine.upsert("settings", { ...(row ? { id: row.id } : {}), key: TRACK, value: on ? "1" : "0" });
  return applyCashTracking(env);
}

export interface CashInHand {
  tracking: boolean;
  withdrawnPaise: number;
  spentPaise: number;
  /** Cash put back into the bank. */
  depositedPaise: number;
  /** Withdrawn minus spent minus what went back to the bank. Below zero means you spent more cash than the ATM withdrawals the app knows of. */
  inHandPaise: number;
  entries: number;
}

export function cashInHand(db: SqlDb): CashInHand {
  const sum = (sql: string): { n: number; c: number } => {
    const r = db.all<{ n: number | null; c: number }>(sql)[0];
    return { n: r?.n ?? 0, c: r?.c ?? 0 };
  };
  const withdrawn = sum(`SELECT sum(amount_paise) AS n, count(*) AS c FROM transactions WHERE deleted = 0 AND rule_id = '${WITHDRAWAL_RULE}' AND status != 'excluded'`);
  const spent = sum(
    `SELECT sum(t.amount_paise) AS n, count(*) AS c FROM transactions t JOIN accounts a ON a.id = t.account_id AND a.deleted = 0 AND a.kind = 'wallet' AND a.institution = '${CASH_INSTITUTION}' AND a.source = 'manual'
      WHERE t.deleted = 0 AND t.direction = 'debit' AND t.status != 'excluded'`,
  );
  const back = sum(`SELECT sum(amount_paise) AS n, count(*) AS c FROM transactions WHERE deleted = 0 AND rule_id = '${DEPOSIT_RULE}' AND status != 'excluded'`);
  return { tracking: cashTracking(db), withdrawnPaise: withdrawn.n, spentPaise: spent.n, depositedPaise: back.n, inHandPaise: withdrawn.n - spent.n - back.n, entries: spent.c };
}
