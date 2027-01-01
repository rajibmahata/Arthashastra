/**
 * One payment, one record (CR-053).
 *
 * The same bank message can reach the phone twice, or two messages can describe one payment. Without a reference
 * number the app cannot tell those from two real purchases, so it is careful:
 *  - Automatically, only identical twins: the same sender, the same text (balance and all) within 10 minutes.
 *  - Asked (CR-060): a likely copy is shown on Activity with a tick box. `suspectedDuplicates` says why. Nothing
 *    changes until you answer, and "Both are real" is remembered.
 *  - By hand, anything else: tick the copy on Activity or on the payment.
 * A duplicate is never deleted. It is excluded (so spending, income and investments count the payment once) and
 * points to the record it copies (`duplicate_of`). Its message stays known, so reading messages again does not bring
 * it back, and "Not a duplicate" puts it back. Works the same for spending and for investment payments.
 */
import type { SqlDb } from "../db/types";
import type { SyncEngine } from "../sync/engine";
import { namesNobody } from "./names";
import { giveMonth, monthChoice } from "./month-choice";

export interface DuplicateEnv {
  db: SqlDb;
  engine: SyncEngine;
}

/** Messages this close with exactly the same words are one message delivered twice. */
export const TWIN_WINDOW_MS = 10 * 60_000;
/** A hand marked duplicate may be a statement line, which has no time of day, so look a day either side. */
const CANDIDATE_WINDOW_MS = 36 * 3_600_000;

type Row = {
  id: string;
  occurred_at: string;
  amount_paise: number;
  direction: string;
  account_id: string | null;
  status: string;
  label_source: string | null;
  duplicate_of: string | null;
  deleted: number;
};

const get = (db: SqlDb, id: string): Row | undefined =>
  db.all<Row>("SELECT id, occurred_at, amount_paise, direction, account_id, status, label_source, duplicate_of, deleted FROM transactions WHERE id = ?", [id])[0];

const sameWords = (s: string): string => s.replace(/\s+/g, " ").trim();

/** Mark `id` as another report of `keeperId`: it stays, and stops counting. */
export async function flagDuplicate(env: DuplicateEnv, id: string, keeperId: string): Promise<void> {
  // What pointed at this record now points at the one that stays: a copy of a copy is a copy of the original.
  for (const r of env.db.all<{ id: string }>("SELECT id FROM transactions WHERE deleted = 0 AND duplicate_of = ?", [id])) {
    await env.engine.upsert("transactions", { id: r.id, duplicate_of: keeperId });
  }
  if (monthChoice(env.engine, keeperId) === null) await giveMonth(env.engine, id, keeperId);
  await env.engine.upsert("transactions", { id, duplicate_of: keeperId, status: "excluded" });
}

/** Identical messages delivered twice: the later payment is flagged as a duplicate of the earlier. Returns how many. */
export async function markTwinMessages(env: DuplicateEnv): Promise<number> {
  const groups = env.db.all<{ sender: string; body: string }>("SELECT sender, body FROM sms_source GROUP BY sender, body HAVING count(*) > 1");
  const real = realPairs(env.db).pairs; // you said both are real: never flagged again
  let marked = 0;
  for (const g of groups) {
    const members = env.db
      .all<{ source_hash: string; received_at: string; body: string }>("SELECT source_hash, received_at, body FROM sms_source WHERE sender = ? AND body = ? ORDER BY received_at", [g.sender, g.body])
      .map((m) => ({ ...m, at: Date.parse(m.received_at) }));
    for (let i = 1; i < members.length; i += 1) {
      const [a, b] = [members[i - 1]!, members[i]!];
      if (Math.abs(b.at - a.at) > TWIN_WINDOW_MS || sameWords(a.body) !== sameWords(b.body)) continue;
      const ta = txnOfMessage(env.db, a.source_hash);
      const tb = txnOfMessage(env.db, b.source_hash);
      if (!ta || !tb || ta.id === tb.id) continue;
      if (ta.status === "excluded" || tb.status === "excluded" || real.has(pairKey(ta.id, tb.id))) continue;
      if (ta.amount_paise !== tb.amount_paise || ta.direction !== tb.direction || ta.account_id !== tb.account_id) continue;
      // The one you labelled yourself stays; otherwise the earlier one.
      const bothOrNone = (ta.label_source === "user") === (tb.label_source === "user");
      const [keep, drop] = (bothOrNone ? ta.occurred_at <= tb.occurred_at : ta.label_source === "user") ? [ta, tb] : [tb, ta];
      await flagDuplicate(env, drop.id, keep.id);
      marked += 1;
    }
  }
  return marked;
}

function txnOfMessage(db: SqlDb, hash: string): Row | undefined {
  const link = db.all<{ transaction_id: string }>("SELECT transaction_id FROM transaction_sources WHERE deleted = 0 AND source_hash = ? LIMIT 1", [hash])[0];
  const t = link ? get(db, link.transaction_id) : undefined;
  return t && t.deleted === 0 ? t : undefined;
}

export interface DuplicateCandidate {
  id: string;
  payee: string;
  day: string;
  time: string;
  amountPaise: number;
  sources: string[];
}

/** Other payments that could be the same one as this: same account, amount and direction, a day either side. */
export function duplicateCandidates(db: SqlDb, id: string): DuplicateCandidate[] {
  const t = get(db, id);
  if (!t || t.deleted === 1) return [];
  const at = Date.parse(t.occurred_at);
  return db
    .all<Row & { cname: string | null; calias: string | null }>(
      `SELECT t.id, t.occurred_at, t.amount_paise, t.direction, t.account_id, t.status, t.label_source, t.duplicate_of, t.deleted, c.name AS cname, c.alias AS calias
         FROM transactions t LEFT JOIN counterparties c ON c.id = t.counterparty_id
        WHERE t.deleted = 0 AND t.id != ? AND t.status != 'excluded' AND t.duplicate_of IS NULL
          AND t.amount_paise = ? AND t.direction = ? AND (t.account_id IS ? OR t.account_id IS NULL OR ? IS NULL)`,
      [id, t.amount_paise, t.direction, t.account_id, t.account_id],
    )
    .filter((o) => Math.abs(Date.parse(o.occurred_at) - at) <= CANDIDATE_WINDOW_MS)
    .sort((a, b) => Math.abs(Date.parse(a.occurred_at) - at) - Math.abs(Date.parse(b.occurred_at) - at))
    .slice(0, 5)
    .map((o) => ({
      id: o.id,
      payee: o.calias || o.cname || "Unknown payee",
      day: new Date(Date.parse(o.occurred_at) + 330 * 60_000).toISOString().slice(0, 10),
      time: new Date(Date.parse(o.occurred_at) + 330 * 60_000).toISOString().slice(11, 16),
      amountPaise: o.amount_paise,
      sources: db.all<{ source: string }>("SELECT DISTINCT source FROM transaction_sources WHERE deleted = 0 AND transaction_id = ?", [o.id]).map((s) => s.source),
    }));
}

/** The duplicates that point at this record, hidden from the totals. */
export function duplicatesOf(db: SqlDb, id: string): { id: string; day: string; time: string }[] {
  return db
    .all<{ id: string; occurred_at: string }>("SELECT id, occurred_at FROM transactions WHERE deleted = 0 AND duplicate_of = ? ORDER BY occurred_at, id", [id])
    .map((r) => ({
      id: r.id,
      day: new Date(Date.parse(r.occurred_at) + 330 * 60_000).toISOString().slice(0, 10),
      time: new Date(Date.parse(r.occurred_at) + 330 * 60_000).toISOString().slice(11, 16),
    }));
}

/** Say that payment `id` is another copy of `ofId`. Both stay on the device; only `id` stops counting. */
export async function markDuplicate(env: DuplicateEnv, id: string, ofId: string): Promise<void> {
  if (id === ofId) throw new Error("A payment cannot be a duplicate of itself");
  const t = get(env.db, id);
  let keeper = get(env.db, ofId);
  if (!t || t.deleted === 1 || !keeper || keeper.deleted === 1) throw new Error("That payment was not found");
  for (let hops = 0; keeper.duplicate_of && hops < 5; hops += 1) {
    const next = get(env.db, keeper.duplicate_of);
    if (!next) break;
    keeper = next; // a copy of a copy is a copy of the original
  }
  if (keeper.id === id) throw new Error("That payment is already marked as a duplicate of this one");
  if (t.amount_paise !== keeper.amount_paise || t.direction !== keeper.direction) {
    throw new Error("A duplicate must be the same amount and direction as the payment it copies");
  }
  await flagDuplicate(env, id, keeper.id);
}

const REAL = "duplicates.real";

function realPairs(db: SqlDb): { id?: string; pairs: Set<string> } {
  const row = db.all<{ id: string; value: string }>("SELECT id, value FROM settings WHERE deleted = 0 AND key = ?", [REAL])[0];
  try {
    return row ? { id: row.id, pairs: new Set(JSON.parse(row.value) as string[]) } : { pairs: new Set() };
  } catch {
    return { ...(row ? { id: row.id } : {}), pairs: new Set() };
  }
}
const pairKey = (a: string, b: string): string => [a, b].sort().join("|");

/** You said that both of these are real payments. */
export const saidBothReal = (db: SqlDb, a: string, b: string): boolean => realPairs(db).pairs.has(pairKey(a, b));

/** "Both are real": this pair is not asked about again, on any of your devices. */
export async function keepBoth(env: DuplicateEnv, a: string, b: string): Promise<void> {
  const { id, pairs } = realPairs(env.db);
  await env.engine.upsert("settings", { ...(id ? { id } : {}), key: REAL, value: JSON.stringify([...pairs.add(pairKey(a, b))].sort()) });
}

export interface Suspect {
  /** The record to tick as the copy. */
  copy: SuspectSide;
  /** The record that stays. */
  keep: SuspectSide;
  payee: string;
  amountPaise: number;
  direction: "debit" | "credit";
  /** Plain words, strongest first. */
  reasons: string[];
}
export interface SuspectSide {
  id: string;
  day: string;
  time: string;
  /** Where it was read from: "sms", "statement" and so on. */
  sources: string[];
  accountLast4: string | null;
  refNo: string | null;
  balanceAfterPaise: number | null;
}

type SuspectRow = Row & { counterparty_id: string | null; ref_no: string | null; balance_after_paise: number | null; cname: string | null; calias: string | null; last4: string | null; source: string | null; srcs: string | null };

const ist = (iso: string): { day: string; time: string } => {
  const s = new Date(Date.parse(iso) + 330 * 60_000).toISOString();
  return { day: s.slice(0, 10), time: s.slice(11, 16) };
};

/**
 * Pairs that look like one payment reported twice, newest first. It asks, it never decides. What it weighs:
 *  - always: the same amount, direction and account (or one of them has no account);
 *  - two different reference numbers, or two different balances after, are two real payments: never asked;
 *  - a name such as "IMPS transfer" is no payee;
 *  - two payees that are both known and differ are only asked about when the balance after is the same;
 *  - messages must be within 10 minutes. A statement line has no time of day, so it is compared by day, and only
 *    against another kind of source: one statement never lists a payment twice.
 */
export function suspectedDuplicates(db: SqlDb, limit = 20): Suspect[] {
  // Grouped first, so a long history is only compared where amounts repeat.
  const rows = db.all<SuspectRow>(
    `SELECT t.id, t.occurred_at, t.amount_paise, t.direction, t.account_id, t.status, t.label_source, t.duplicate_of, t.deleted,
            t.counterparty_id, t.ref_no, t.balance_after_paise, c.name AS cname, c.alias AS calias, a.last4, t.source,
            (SELECT group_concat(DISTINCT s.source) FROM transaction_sources s WHERE s.deleted = 0 AND s.transaction_id = t.id) AS srcs
       FROM transactions t LEFT JOIN counterparties c ON c.id = t.counterparty_id LEFT JOIN accounts a ON a.id = t.account_id
      WHERE t.deleted = 0 AND t.status != 'excluded' AND t.duplicate_of IS NULL
        AND (t.amount_paise, t.direction) IN (SELECT amount_paise, direction FROM transactions WHERE deleted = 0 AND status != 'excluded' GROUP BY 1, 2 HAVING count(*) > 1)
      ORDER BY t.amount_paise, t.direction, datetime(t.occurred_at), t.id`,
  );
  const real = realPairs(db).pairs;
  const out: { at: number; s: Suspect }[] = [];
  const taken = new Set<string>();
  for (let i = 0; i < rows.length; i += 1) {
    const a = rows[i]!;
    const at = Date.parse(a.occurred_at);
    for (let j = i + 1; j < rows.length; j += 1) {
      const b = rows[j]!;
      if (b.amount_paise !== a.amount_paise || b.direction !== a.direction || Date.parse(b.occurred_at) - at > 86_400_000) break;
      if (taken.has(a.id)) break;
      if (taken.has(b.id) || real.has(pairKey(a.id, b.id))) continue;
      const reasons = whySame(a, b);
      if (!reasons) continue;
      // The one you labelled stays, then the one with a reference number, then the earlier one.
      const rank = (r: SuspectRow): number => (r.label_source === "user" ? 2 : 0) + (r.ref_no !== null ? 1 : 0);
      const [keep, copy] = rank(b) > rank(a) ? [b, a] : [a, b];
      taken.add(a.id).add(b.id);
      out.push({
        at: Date.parse(copy.occurred_at),
        s: {
          copy: side(copy),
          keep: side(keep),
          payee: keep.calias || keep.cname || copy.calias || copy.cname || "Unknown payee",
          amountPaise: a.amount_paise,
          direction: a.direction === "credit" ? "credit" : "debit",
          reasons,
        },
      });
    }
  }
  return out.sort((x, y) => y.at - x.at).slice(0, limit).map((x) => x.s);
}

const side = (r: SuspectRow): SuspectSide => ({
  id: r.id,
  ...ist(r.occurred_at),
  sources: r.srcs ? r.srcs.split(",") : r.source ? [r.source] : [],
  accountLast4: r.last4,
  refNo: r.ref_no,
  balanceAfterPaise: r.balance_after_paise,
});

const differ = <T>(a: T | null, b: T | null): boolean => a !== null && b !== null && a !== b;

function whySame(a: SuspectRow, b: SuspectRow): string[] | null {
  if (differ(a.account_id, b.account_id) || differ(a.ref_no, b.ref_no) || differ(a.balance_after_paise, b.balance_after_paise)) return null;
  const sameBalance = a.balance_after_paise !== null && a.balance_after_paise === b.balance_after_paise;
  const payee = (r: SuspectRow): string | null => (namesNobody(r.cname) ? null : r.counterparty_id); // "IMPS transfer" is no payee
  if (differ(payee(a), payee(b)) && !sameBalance) return null;
  const only = (r: SuspectRow): boolean => r.srcs === "statement";
  const reasons: string[] = [];
  if (sameBalance) reasons.push("The balance after is the same in both");
  if (only(a) || only(b)) {
    if (only(a) && only(b)) return null;
    if (ist(a.occurred_at).day !== ist(b.occurred_at).day) return null;
    reasons.push("One is from a statement and one is from another source, on the same day");
  } else {
    const gap = Math.abs(Date.parse(b.occurred_at) - Date.parse(a.occurred_at));
    if (gap > TWIN_WINDOW_MS) return null;
    const minutes = Math.round(gap / 60_000);
    reasons.push(minutes === 0 ? "They came within the same minute" : `They are ${minutes} ${minutes === 1 ? "minute" : "minutes"} apart`);
  }
  if (a.account_id !== null && a.account_id === b.account_id) reasons.push("They are on the same account");
  return reasons;
}

/** Put a payment back: it counts again, and the app does not mark or ask about this pair again. */
export async function unmarkDuplicate(env: DuplicateEnv, id: string): Promise<void> {
  const t = env.db.all<{ label_source: string | null; category_id: string | null; duplicate_of: string | null }>("SELECT label_source, category_id, duplicate_of FROM transactions WHERE id = ? AND deleted = 0", [id])[0];
  if (!t) return;
  const status = t.label_source === "user" ? "confirmed" : t.category_id ? "auto" : "needs_review";
  if (t.duplicate_of) await keepBoth(env, id, t.duplicate_of);
  await env.engine.upsert("transactions", { id, duplicate_of: null, status });
}
