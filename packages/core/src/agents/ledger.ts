/**
 * One payment, one transaction (docs/05 rule 1; plan M4 D5).
 *
 * - recordParsed: stores a parsed payment, or links its source to the transaction that already
 *   has the same reference.
 * - mergeClose: merges two reports of one payment when exactly one of them has a reference:
 *   same account, amount and direction within 3 minutes, payees and balances not in conflict.
 *   Never two reports without a reference (two card swipes look like that).
 *
 * Every write goes through the sync engine, so it reaches the other devices.
 */
import type { SqlDb, SqlValue } from "../db/types";
import type { SyncEngine } from "../sync/engine";
import { isInstitution } from "./sms-headers";
import type { ParsedTxn } from "./process-api";

export const MERGE_WINDOW_MS = 3 * 60 * 1000;
const PHONE_HANDLE = /^(?:\+?91)?\d{10}@\w+$/;

export interface Ctx {
  db: SqlDb;
  engine: SyncEngine;
}

type TxnRow = Record<string, SqlValue> & { id: string };

export function normalizeName(name: string): string {
  return name.toUpperCase().split(/\s+/).filter(Boolean).join(" ");
}

function accountFor(ctx: Ctx, p: ParsedTxn, header: string | null): string | null {
  if (p.account_last4 === null) return null;
  const kinds = p.account_kind === "card" ? ["card"] : ["bank", "wallet"];
  const rows = ctx.db.all<{ id: string; institution: string }>(
    `SELECT id, institution FROM accounts WHERE deleted = 0 AND last4 = ? AND kind IN (${kinds.map(() => "?").join(",")})`,
    [p.account_last4, ...kinds],
  );
  const matches = rows.filter((r) => header === null || isInstitution(header, r.institution));
  if (matches.length === 1) return matches[0]!.id;
  if (matches.length === 0 && p.account_kind === "card") {
    const card = ctx.db.all<{ account_id: string }>(
      "SELECT account_id FROM payment_ids WHERE deleted = 0 AND kind = 'card' AND value = ?",
      [p.account_last4],
    );
    if (card.length === 1) return card[0]!.account_id;
  }
  return null;
}

async function counterpartyFor(ctx: Ctx, name: string | null): Promise<string | null> {
  if (name === null) return null;
  const normalized = normalizeName(name);
  const found = ctx.db.all<{ id: string }>("SELECT id FROM counterparties WHERE deleted = 0 AND normalized = ?", [normalized]);
  if (found.length) return found[0]!.id;
  // Provisional kind: M6 matches the directory and decides.
  return ctx.engine.upsert("counterparties", {
    kind: PHONE_HANDLE.test(name) ? "person" : "merchant",
    name,
    normalized,
  });
}

const sourcesOf = (ctx: Ctx, id: string): string[] =>
  ctx.db
    .all<{ source: string }>("SELECT source FROM transaction_sources WHERE deleted = 0 AND transaction_id = ?", [id])
    .map((r) => r.source);

const isLabelled = (t: TxnRow): boolean => t["category_id"] !== null || t["label_source"] !== null || t["status"] !== "auto";

function mergeCodes(a: SqlValue, b: string[]): string {
  const have = typeof a === "string" && a ? (JSON.parse(a) as string[]) : [];
  return JSON.stringify([...new Set([...have, ...b])]);
}

/** Fill only what the transaction does not know yet. */
function filled(target: TxnRow, from: Record<string, SqlValue>, codes: string[]): Record<string, SqlValue> {
  const out: Record<string, SqlValue> = { id: target.id };
  for (const key of ["account_id", "counterparty_id", "ref_no", "balance_after_paise"]) {
    out[key] = target[key] ?? from[key] ?? null;
  }
  out["mode"] = target["mode"] && target["mode"] !== "other" ? target["mode"] : (from["mode"] ?? target["mode"] ?? null);
  out["codes"] = mergeCodes(target["codes"] ?? null, codes);
  return out;
}

export interface Recorded {
  id: string;
  created: boolean;
  merged: boolean;
}

export async function recordParsed(
  ctx: Ctx,
  p: ParsedTxn,
  source: { source: string; sourceHash: string; header: string | null },
): Promise<Recorded> {
  const accountId = accountFor(ctx, p, source.header);
  // Statements pad references with zeros.
  const ref = (p.ref_no ?? "").replace(/^0+/, "") || null;
  const common = {
    account_id: accountId,
    counterparty_id: await counterpartyFor(ctx, p.counterparty_raw),
    ref_no: ref,
    balance_after_paise: p.balance_after_paise,
    mode: p.mode,
  };
  const link = (transactionId: string): Promise<string> =>
    ctx.engine.upsert("transaction_sources", {
      transaction_id: transactionId,
      source: source.source,
      source_hash: source.sourceHash,
    });

  if (ref !== null) {
    const same = ctx.db.all<TxnRow>(
      `SELECT * FROM transactions WHERE deleted = 0 AND amount_paise = ? AND direction = ? AND ref_no = ?
         AND (? IS NULL OR account_id = ? OR account_id IS NULL)
       ORDER BY account_id IS NULL, id LIMIT 1`,
      [p.amount_paise, p.direction, ref, accountId, accountId],
    )[0];
    if (same) {
      await ctx.engine.upsert("transactions", filled(same, common, p.codes));
      await link(same.id);
      return { id: same.id, created: false, merged: true };
    }
  }
  const id = await ctx.engine.upsert("transactions", {
    ...common,
    occurred_at: p.occurred_at,
    amount_paise: p.amount_paise,
    direction: p.direction,
    status: "auto",
    source: source.source,
    source_hash: source.sourceHash,
    codes: JSON.stringify(p.codes),
  });
  await link(id);
  const survivor = await mergeClose(ctx, id);
  return { id: survivor, created: survivor === id, merged: survivor !== id };
}

const compatible = (a: TxnRow, b: TxnRow): boolean =>
  (["ref_no", "balance_after_paise"] as const).every((k) => a[k] === null || b[k] === null || a[k] === b[k]);

/** The id that now stands for this payment. */
export async function mergeClose(ctx: Ctx, id: string): Promise<string> {
  const one = ctx.engine.get("transactions", id) as TxnRow | undefined;
  if (!one || one["deleted"] === 1 || one["account_id"] === null) return id;
  const sources = sourcesOf(ctx, id);
  if (sources.length > 0 && sources.every((s) => s === "statement")) return id; // no time of day
  const at = Date.parse(String(one["occurred_at"]));
  const near = ctx.db
    .all<TxnRow>(
      `SELECT * FROM transactions WHERE deleted = 0 AND id != ? AND account_id = ? AND amount_paise = ? AND direction = ?`,
      [id, one["account_id"] ?? null, one["amount_paise"] ?? null, one["direction"] ?? null],
    )
    .filter((o) => Math.abs(Date.parse(String(o["occurred_at"])) - at) <= MERGE_WINDOW_MS);
  const candidates = near.filter((o) => {
    const os = sourcesOf(ctx, o.id);
    return (
      // Exactly one report has a reference: two without one are as likely two purchases.
      (one["ref_no"] === null) !== (o["ref_no"] === null) &&
      (one["counterparty_id"] === null || o["counterparty_id"] === null || one["counterparty_id"] === o["counterparty_id"]) &&
      compatible(one, o) &&
      !(os.length > 0 && os.every((s) => s === "statement"))
    );
  });
  if (!candidates.length) return id;
  const other = candidates.reduce((best, c) =>
    Math.abs(Date.parse(String(c["occurred_at"])) - at) < Math.abs(Date.parse(String(best["occurred_at"])) - at) ? c : best,
  );
  let [keep, drop] = [one, other].sort((a, b) => (a.id < b.id ? -1 : 1)) as [TxnRow, TxnRow];
  if (isLabelled(drop)) [keep, drop] = [drop, keep];
  if (isLabelled(drop)) return id; // both labelled: never delete one
  await absorb(ctx, keep, drop);
  return keep.id;
}

async function absorb(ctx: Ctx, keep: TxnRow, drop: TxnRow): Promise<void> {
  const links = ctx.db.all<{ id: string }>("SELECT id FROM transaction_sources WHERE deleted = 0 AND transaction_id = ?", [drop.id]);
  for (const l of links) await ctx.engine.upsert("transaction_sources", { id: l.id, transaction_id: keep.id });
  await ctx.engine.remove("transactions", drop.id);
  const codes = typeof drop["codes"] === "string" && drop["codes"] ? (JSON.parse(drop["codes"]) as string[]) : [];
  await ctx.engine.upsert("transactions", filled(keep, drop, codes));
}
