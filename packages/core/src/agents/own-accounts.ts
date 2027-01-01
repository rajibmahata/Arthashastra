/**
 * own-accounts: what one message alone says about a move between your accounts (CR-092).
 *
 *   - "debited from a/c xx1234 to a/c xx5678" and 5678 is an account of yours: a move, also when the bank never reports the
 *     other side. After an hour without that report the other side is written as a mirror, so its balance is right too.
 *   - A UPI ID that once stood on a move proved by its reference number is yours. Money from it or to it is a move.
 *   - "NEFT money transfer Ref N has been credited to A/c XX4444" tells you that your payment reached someone. It is no
 *     income, and 4444 is not an account of yours.
 *
 * Only accounts that are surely yours count (own-moves.ts sureAccounts). What you told the app to remember for a payee goes
 * first. Your own label is never changed, nor a payment you said is not a move between your accounts.
 */
import type { SqlDb, SqlValue } from "../db/types";
import type { SyncEngine } from "../sync/engine";
import { categoryId } from "./label";
import { clearLabel, UNLABELLED } from "./label-clear";
import { counterpartyFor } from "./ledger";
import { accountTail, isHandle, namesNobody } from "./names";
import { MIRROR_SOURCE, NOT_OWN, REF_WINDOW_MS, sureAccounts, writeMirror } from "./own-moves";

export const OWN_ACCOUNT_RULE = "own_move.own_account";
export const OWN_UPI_RULE = "own_move.own_upi";
const SELF = "own_move.self_transfer";
/** The report of the other side normally comes within seconds. */
export const REPORT_WAIT_MS = 60 * 60 * 1000;

interface Env {
  db: SqlDb;
  engine: SyncEngine;
}
type Row = Record<string, SqlValue>;
type Bank = { id: string; last4: string };

/** Your other accounts that end with these digits. A bank may print three of them. */
const named = (all: Bank[], tail: string, from: SqlValue | undefined): Bank[] => all.filter((a) => a.id !== from && (a.last4.endsWith(tail) || tail.endsWith(a.last4)));

/** UPI IDs proved to be yours, by counterparty id: the same reference number left one account of yours and reached another.
 * Not one that you gave another label by hand. */
function provenHandles(db: SqlDb): Set<string> {
  const proven = db.all<{ id: string; name: string }>(
    `SELECT DISTINCT c.id, c.normalized AS name FROM transactions t
       JOIN transactions p ON p.id = t.paired_with AND p.deleted = 0 AND p.paired_with = t.id AND p.ref_no = t.ref_no
       JOIN counterparties c ON c.id = t.counterparty_id AND c.deleted = 0
       JOIN accounts a ON a.id = t.account_id AND a.deleted = 0 AND a.is_own = 1 AND a.kind = 'bank'
       JOIN accounts b ON b.id = p.account_id AND b.deleted = 0 AND b.is_own = 1 AND b.kind = 'bank'
      WHERE t.deleted = 0 AND t.status != 'excluded' AND t.flow_type = 'own_move' AND c.normalized LIKE '%@%'`,
  );
  if (proven.length === 0) return new Set();
  const denied = new Set(
    db
      .all<{ id: string }>(`SELECT DISTINCT counterparty_id AS id FROM transactions WHERE deleted = 0 AND counterparty_id IS NOT NULL AND ((label_source = 'user' AND flow_type IS NOT 'own_move') OR paired_with = '${NOT_OWN}')`)
      .map((r) => r.id),
  );
  return new Set(proven.filter((r) => isHandle(r.name) && !denied.has(r.id)).map((r) => r.id));
}

/** Label what is a move by its own words. Safe to run again. */
export async function labelOwnAccountMoves(env: Env & { hash: (text: string) => string }): Promise<number> {
  const remembered = env.db.all<{ conditions: string }>("SELECT conditions FROM rules WHERE deleted = 0 AND active = 1 AND layer = 'user' AND created_by = 'user'").map((x) => x.conditions);
  const asked = new Map<string, boolean>();
  const yoursToSay = (name: string): boolean => {
    if (remembered.length === 0) return false;
    if (!asked.has(name)) asked.set(name, remembered.some((c) => c.includes(env.hash(name))));
    return asked.get(name)!;
  };
  const mine = sureAccounts(env.db);
  const handles = provenHandles(env.db);
  const rows = env.db.all<Row>(
    `SELECT t.id, t.account_id, t.direction, t.counterparty_id, t.flow_type, t.rule_id, t.paired_with, c.normalized AS name FROM transactions t
       JOIN counterparties c ON c.id = t.counterparty_id AND c.deleted = 0
      WHERE t.deleted = 0 AND t.status != 'excluded' AND t.label_source IS NOT 'user' AND (c.normalized LIKE 'ACCOUNT ENDING %' OR c.normalized LIKE '%@%')`,
  );
  let n = 0;
  for (const t of rows) {
    const tail = accountTail(String(t["name"]));
    const toMine = tail !== null && t["direction"] === "debit" && named(mine, tail, t["account_id"]).length > 0;
    const rule = yoursToSay(String(t["name"])) ? null : toMine ? OWN_ACCOUNT_RULE : handles.has(String(t["counterparty_id"])) ? OWN_UPI_RULE : null;
    if (rule === null) {
      // The account was removed, or you said the UPI ID is someone else.
      if ((t["rule_id"] === OWN_ACCOUNT_RULE || t["rule_id"] === OWN_UPI_RULE) && t["paired_with"] === null) await env.engine.upsert("transactions", { id: String(t["id"]), ...UNLABELLED });
      continue;
    }
    if (t["flow_type"] === "own_move" || t["paired_with"] === NOT_OWN) continue;
    await env.engine.upsert("transactions", { id: String(t["id"]), flow_type: "own_move", category_id: categoryId(SELF), subcategory_id: null, rule_id: rule, confidence: 0.95, label_source: "rule", status: "auto" });
    n += 1;
  }
  return n;
}

/** The bank told where the money went and never reported its arrival: write that side, so the balance there moves too. The
 * real report takes its place when it comes (own-moves.ts mergeMirrors). */
export async function mirrorNamedAccounts(env: Env, now: number): Promise<number> {
  const mine = sureAccounts(env.db);
  let n = 0;
  for (const t of env.db.all<Row>(
    `SELECT t.id, t.account_id, t.occurred_at, t.amount_paise, t.direction, t.mode, c.normalized AS name FROM transactions t JOIN counterparties c ON c.id = t.counterparty_id
      WHERE t.deleted = 0 AND t.status != 'excluded' AND t.rule_id = ? AND t.paired_with IS NULL`,
    [OWN_ACCOUNT_RULE],
  )) {
    const at = Date.parse(String(t["occurred_at"]));
    if (!(now - at >= REPORT_WAIT_MS)) continue;
    const to = named(mine, accountTail(String(t["name"])) ?? "-", t["account_id"]);
    if (to.length !== 1) continue;
    // A credit there that could be it, but was not clear enough to join: writing a second one would count the money twice.
    const waiting = env.db
      .all<{ at: string }>("SELECT occurred_at AS at FROM transactions WHERE deleted = 0 AND status != 'excluded' AND direction = 'credit' AND account_id = ? AND amount_paise = ? AND paired_with IS NULL AND source != ?", [to[0]!.id, t["amount_paise"] ?? null, MIRROR_SOURCE])
      .some((c) => Math.abs(Date.parse(c.at) - at) <= REF_WINDOW_MS);
    if (waiting) continue;
    await writeMirror(env, { id: String(t["id"]), at, amount: Number(t["amount_paise"]), mode: String(t["mode"] ?? "other") }, "debit", to[0]!.id, categoryId(SELF), OWN_ACCOUNT_RULE, 0.95);
    n += 1;
  }
  return n;
}

/** The settings row that says a payment is only the note of another one: this, then its id. The value is the other payment.
 * The message text stays on the phone, so this tells your other devices. */
const NOTE_KEY = "payee_note:";

/** Words of a message about the account of the payee. "credited to your account" is always about yours. */
const NOTE = /\b(money transfer|beneficiary|payee)\b|\ba\/?c\s*(?:no\.?\s*)?[x*]*\d{3,}\s*\([A-Z][A-Z .]+\)/i;
const YOURS = /\byour\s+(?:\w+\s+){0,2}?(?:a\/c|acct?|account)\b/i;

/** Take back what the reader made of "your payment was credited to A/c XX4444": an account that is not yours, and money in.
 * The note is joined to the payment it is about. Only with the same reference and amount, and never for an account that is
 * surely yours. */
export async function dropPayeeNotes(env: Env): Promise<number> {
  const accounts = new Set<string>();
  const drop = async (note: Row, debitId: string): Promise<void> => {
    const id = String(note["id"]);
    for (const l of env.db.all<{ id: string }>("SELECT id FROM transaction_sources WHERE deleted = 0 AND transaction_id = ?", [id])) await env.engine.upsert("transaction_sources", { id: l.id, transaction_id: debitId });
    await env.engine.remove("transactions", id);
    const debit = env.engine.get("transactions", debitId);
    if (debit?.["paired_with"] === id) await clearLabel(env.engine, debitId, { paired_with: null });
    if (typeof note["account_id"] === "string") accounts.add(note["account_id"]);
  };
  let n = 0;
  // Found on another device, and written here again before its removal arrived.
  for (const m of env.db.all<Row>(
    `SELECT t.id, t.account_id, s.value AS debit FROM settings s JOIN transactions t ON t.id = substr(s.key, ${NOTE_KEY.length + 1}) AND t.deleted = 0 WHERE s.deleted = 0 AND s.key LIKE '${NOTE_KEY}%' AND t.label_source IS NOT 'user'`,
  )) {
    await drop(m, String(m["debit"]));
    n += 1;
  }
  const sure = new Set(sureAccounts(env.db).map((a) => a.id));
  const rows = env.db.all<Row>(
    `SELECT t.id, t.account_id, t.amount_paise, t.ref_no, t.occurred_at, c.normalized AS name, a.last4,
            (SELECT group_concat(COALESCE(m.body, ''), char(10)) FROM transaction_sources s LEFT JOIN sms_source m ON m.source_hash = s.source_hash WHERE s.transaction_id = t.id AND s.deleted = 0) AS body
       FROM transactions t LEFT JOIN counterparties c ON c.id = t.counterparty_id LEFT JOIN accounts a ON a.id = t.account_id AND a.deleted = 0
      WHERE t.deleted = 0 AND t.direction = 'credit' AND t.source = 'sms' AND t.status != 'excluded' AND t.ref_no IS NOT NULL AND t.balance_after_paise IS NULL AND t.label_source IS NOT 'user'
        AND (a.id IS NULL OR (a.needs_review = 1 AND a.source = 'sms' AND a.kind = 'bank'))`,
  );
  for (const note of rows) {
    const body = String(note["body"] ?? "");
    if (sure.has(String(note["account_id"])) || !NOTE.test(body) || YOURS.test(body) || !namesNobody(typeof note["name"] === "string" ? note["name"] : null)) continue;
    const debits = env.db
      .all<Row>("SELECT id, occurred_at, label_source, flow_type, counterparty_id FROM transactions WHERE deleted = 0 AND status != 'excluded' AND direction = 'debit' AND amount_paise = ? AND ref_no = ? AND account_id IS NOT NULL AND account_id IS NOT ?", [note["amount_paise"] ?? null, note["ref_no"] ?? null, note["account_id"] ?? null])
      .filter((d) => Math.abs(Date.parse(String(d["occurred_at"])) - Date.parse(String(note["occurred_at"]))) <= REF_WINDOW_MS);
    const debit = debits[0];
    if (!debit || debits.length !== 1 || (debit["label_source"] === "user" && debit["flow_type"] === "own_move")) continue;
    const id = String(debit["id"]);
    const key = `${NOTE_KEY}${String(note["id"])}`;
    await env.engine.upsert("settings", { id: key, key, value: id });
    await drop(note, id);
    // The note says where the money went. If you add that account as yours later, the payment becomes a move by itself.
    const payee = env.db.all<{ normalized: string }>("SELECT normalized FROM counterparties WHERE id = ?", [debit["counterparty_id"] ?? null])[0]?.normalized ?? null;
    if (typeof note["last4"] === "string" && namesNobody(payee)) await env.engine.upsert("transactions", { id, counterparty_id: await counterpartyFor(env, `Account ending ${note["last4"]}`) });
    n += 1;
  }
  for (const a of accounts) {
    const row = env.engine.get("accounts", a);
    if (row && row["deleted"] !== 1 && row["needs_review"] === 1 && env.db.all("SELECT 1 FROM transactions WHERE deleted = 0 AND account_id = ? LIMIT 1", [a]).length === 0) await env.engine.remove("accounts", a);
  }
  return n;
}
