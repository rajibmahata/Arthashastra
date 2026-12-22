/**
 * One payment, one record (CR-053).
 *
 * The same bank message can reach the phone twice, or two messages can describe one payment. Without a reference
 * number the app cannot tell those from two real purchases, so it is careful:
 *  - Automatically, only identical twins: the same sender, the same text (balance and all) within 10 minutes.
 *  - By hand, anything else: "Mark as duplicate" on the payment details.
 * A duplicate is never deleted. It is excluded (so spending, income and investments count the payment once) and
 * points to the record it copies (`duplicate_of`). Its message stays known, so reading messages again does not bring
 * it back, and "Not a duplicate" puts it back. Works the same for spending and for investment payments.
 */
import type { SqlDb } from "../db/types";
import type { SyncEngine } from "../sync/engine";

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

async function flag(env: DuplicateEnv, id: string, keeperId: string): Promise<void> {
  // What pointed at this record now points at the one that stays: a copy of a copy is a copy of the original.
  for (const r of env.db.all<{ id: string }>("SELECT id FROM transactions WHERE deleted = 0 AND duplicate_of = ?", [id])) {
    await env.engine.upsert("transactions", { id: r.id, duplicate_of: keeperId });
  }
  await env.engine.upsert("transactions", { id, duplicate_of: keeperId, status: "excluded" });
}

/** Identical messages delivered twice: the later payment is flagged as a duplicate of the earlier. Returns how many. */
export async function markTwinMessages(env: DuplicateEnv): Promise<number> {
  const groups = env.db.all<{ sender: string; body: string }>("SELECT sender, body FROM sms_source GROUP BY sender, body HAVING count(*) > 1");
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
      if (ta.status === "excluded" || tb.status === "excluded") continue;
      if (ta.amount_paise !== tb.amount_paise || ta.direction !== tb.direction || ta.account_id !== tb.account_id) continue;
      // The one you labelled yourself stays; otherwise the earlier one.
      const bothOrNone = (ta.label_source === "user") === (tb.label_source === "user");
      const [keep, drop] = (bothOrNone ? ta.occurred_at <= tb.occurred_at : ta.label_source === "user") ? [ta, tb] : [tb, ta];
      await flag(env, drop.id, keep.id);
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
  await flag(env, id, keeper.id);
}

/** Put a payment back: it counts again. */
export async function unmarkDuplicate(env: DuplicateEnv, id: string): Promise<void> {
  const t = env.db.all<{ label_source: string | null; category_id: string | null }>("SELECT label_source, category_id FROM transactions WHERE id = ? AND deleted = 0", [id])[0];
  if (!t) return;
  const status = t.label_source === "user" ? "confirmed" : t.category_id ? "auto" : "needs_review";
  await env.engine.upsert("transactions", { id, duplicate_of: null, status });
}
