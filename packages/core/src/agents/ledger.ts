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
import { isCardName } from "./liabilities";
import type { SqlDb, SqlValue } from "../db/types";
import type { SyncEngine } from "../sync/engine";
import { institutionName, isInstitution } from "./sms-headers";
import type { ParsedTxn } from "./process-api";
import { giveMonth } from "./month-choice";
import { namesNobody } from "./names";
import { keepPayee, payeeChosen } from "./payee-choice";

/** Payments read from your own list (an expense sheet), not from a bank. */
export const LIST_SOURCE = "excel";
/** You or the app said it is not a payment (agents/not-payment.ts): no report of a real payment is joined to it. */
const A_PAYMENT = "(status != 'excluded' OR duplicate_of IS NOT NULL)";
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

/**
 * A debit card is not an account of its own: its spending is the spending of the bank account behind it.
 * Found by the card digits the owner linked, or, when the bank has exactly one of your accounts, linked now.
 * Never invented as a credit card account (docs/decisions/011).
 */
async function debitCardAccount(ctx: Ctx, p: ParsedTxn, header: string | null): Promise<string | null> {
  const linked = ctx.db.all<{ account_id: string }>(
    `SELECT p.account_id FROM payment_ids p JOIN accounts a ON a.id = p.account_id AND a.deleted = 0
      WHERE p.deleted = 0 AND p.kind = 'card' AND p.value = ? AND a.kind != 'card'`,
    [p.account_last4],
  );
  if (linked.length === 1) return linked[0]!.account_id;
  if (linked.length > 1 || header === null) return null;
  const banks = ctx.db
    .all<{ id: string; institution: string }>("SELECT id, institution FROM accounts WHERE deleted = 0 AND kind = 'bank'")
    .filter((a) => isInstitution(header, a.institution));
  if (banks.length !== 1) return null;
  await ctx.engine.upsert("payment_ids", { account_id: banks[0]!.id, kind: "card", value: p.account_last4! });
  return banks[0]!.id;
}

export async function accountFor(ctx: Ctx, p: ParsedTxn, header: string | null): Promise<string | null> {
  if (p.account_last4 === null) return null;
  // A card company has no bank accounts, whatever words its message uses.
  if (header !== null && isCardName(institutionName(header))) p = { ...p, account_kind: "card" };
  if (p.account_kind === "card" && p.card_type === "debit") return debitCardAccount(ctx, p, header);
  const kinds = p.account_kind === "card" ? ["card"] : ["bank", "wallet"];
  // ICICI prints three digits (XX234): they match an account whose last 4 end with them.
  const rows = ctx.db.all<{ id: string; institution: string }>(
    `SELECT id, institution FROM accounts WHERE deleted = 0 AND (last4 = ? OR (length(?) = 3 AND substr(last4, -3) = ?))
        AND kind IN (${kinds.map(() => "?").join(",")})`,
    [p.account_last4, p.account_last4, p.account_last4, ...kinds],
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
  if (matches.length === 0) return suggestAccount(ctx, p, header);
  return null;
}

/** A message from a bank sender for an account the app does not know yet: add it for the owner to keep or delete
 * (docs/decisions/009). Only the bank name and the last 4 digits. Not added if the owner deleted it before. */
async function suggestAccount(ctx: Ctx, p: ParsedTxn, header: string | null): Promise<string | null> {
  const institution = header === null ? null : institutionName(header);
  if (institution === null || p.account_last4 === null) return null;
  const kind = p.account_kind === "card" ? "card" : "bank";
  const refused = ctx.db.all(
    "SELECT 1 FROM ignored_accounts WHERE deleted = 0 AND institution = ? AND last4 = ? AND kind = ?",
    [institution, p.account_last4, kind],
  );
  if (refused.length > 0) return null;
  return ctx.engine.upsert("accounts", { kind, institution, last4: p.account_last4, is_own: 1, source: "sms", needs_review: 1 });
}

export async function counterpartyFor(ctx: Ctx, name: string | null): Promise<string | null> {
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

/** You decided something about this record. A label from a rule or the model is not a decision: it is made again. */
const isYours = (t: TxnRow): boolean => t["label_source"] === "user" || t["status"] === "confirmed" || t["status"] === "excluded" || t["paired_with"] === "-";

const LABEL = ["flow_type", "category_id", "subcategory_id", "confidence", "rule_id", "label_source", "status", "paired_with"] as const;

/** What the record that stays takes from the one that goes: its label when you gave it, or when the other has none, and
 * the note. */
function carried(keep: TxnRow, drop: TxnRow): Record<string, SqlValue> {
  const out: Record<string, SqlValue> = {};
  if (isYours(drop) || (!isYours(keep) && keep["category_id"] === null && drop["category_id"] !== null)) {
    for (const k of LABEL) out[k] = drop[k] ?? null;
  }
  if (keep["notes"] === null && drop["notes"] !== null) out["notes"] = drop["notes"] ?? null;
  return out;
}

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
  source: { source: string; sourceHash: string; header: string | null; accountId?: string },
): Promise<Recorded> {
  // A statement is uploaded for one chosen account; an SMS finds its account by last 4.
  const accountId = source.accountId ?? (await accountFor(ctx, p, source.header));
  // Statements pad references with zeros.
  const ref = (p.ref_no ?? "").replace(/^0+/, "") || null;
  const common: Record<string, SqlValue> = {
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
      `SELECT * FROM transactions WHERE deleted = 0 AND amount_paise = ? AND direction = ? AND ref_no = ? AND ${A_PAYMENT}
         AND (? IS NULL OR account_id = ? OR account_id IS NULL)
       ORDER BY account_id IS NULL, id LIMIT 1`,
      [p.amount_paise, p.direction, ref, accountId, accountId],
    )[0];
    // Two lines of one statement are two payments, whatever their reference says.
    if (same && source.source === "statement" && sourcesOf(ctx, same.id).includes("statement")) {
      common.ref_no = null;
    } else if (same) {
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
  const survivor = await mergeStatement(ctx, await mergeClose(ctx, id));
  if (survivor === id) await mergeListed(ctx, id);
  return { id: survivor, created: survivor === id, merged: survivor !== id };
}

/**
 * The same message read again with better parsers (CR-045 "Read messages again"). Only what the reader adds is
 * written: the payee, the reference, the balance, the account, how the money moved. Amount, direction and time are
 * never changed. A new payee clears a label that a rule or the model gave, so the payment is labelled again;
 * your own label and a pairing of own moves stay. Returns true when something changed.
 */
export async function refreshParsed(ctx: Ctx, transactionId: string, p: ParsedTxn, header: string | null): Promise<boolean> {
  const t = ctx.engine.get("transactions", transactionId) as TxnRow | undefined;
  if (!t || t["deleted"] === 1 || t["amount_paise"] !== p.amount_paise || t["direction"] !== p.direction) return false;
  const patch: Record<string, SqlValue> = {};
  const ref = (p.ref_no ?? "").replace(/^0+/, "") || null;
  if (t["ref_no"] === null && ref !== null) patch["ref_no"] = ref;
  if (t["balance_after_paise"] === null && p.balance_after_paise !== null) patch["balance_after_paise"] = p.balance_after_paise;
  if ((t["mode"] === null || t["mode"] === "other") && p.mode !== "other") patch["mode"] = p.mode;
  if (t["account_id"] === null) {
    const account = await accountFor(ctx, p, header);
    if (account !== null) patch["account_id"] = account;
  }
  const codes = mergeCodes(t["codes"] ?? null, p.codes);
  if (codes !== (t["codes"] ?? JSON.stringify([]))) patch["codes"] = codes;
  const payee = payeeChosen(ctx.engine, transactionId) ? null : await counterpartyFor(ctx, p.counterparty_raw);
  if (payee !== null && payee !== t["counterparty_id"]) {
    patch["counterparty_id"] = payee;
    const paired = typeof t["paired_with"] === "string" && t["paired_with"] !== "-";
    if (t["label_source"] !== "user" && !paired && t["status"] !== "confirmed" && t["status"] !== "excluded") {
      Object.assign(patch, { flow_type: null, category_id: null, subcategory_id: null, rule_id: null, confidence: null, label_source: null, status: "auto" });
    }
  }
  if (Object.keys(patch).length === 0) return false;
  await ctx.engine.upsert("transactions", { id: transactionId, ...patch });
  return true;
}

const compatible = (a: TxnRow, b: TxnRow): boolean =>
  (["ref_no", "balance_after_paise"] as const).every((k) => a[k] === null || b[k] === null || a[k] === b[k]);

/** No payee, or only words such as "IMPS transfer". */
const unnamed = (ctx: Ctx, t: TxnRow): boolean => namesNobody(ctx.db.all<{ normalized: string }>("SELECT normalized FROM counterparties WHERE id = ?", [t["counterparty_id"] ?? null])[0]?.normalized ?? null);

/** The id that now stands for this payment. */
export async function mergeClose(ctx: Ctx, id: string): Promise<string> {
  const one = ctx.engine.get("transactions", id) as TxnRow | undefined;
  if (!one || one["deleted"] === 1 || one["account_id"] === null) return id;
  const sources = sourcesOf(ctx, id);
  if (sources.length > 0 && sources.every((s) => s === "statement")) return id; // no time of day
  const at = Date.parse(String(one["occurred_at"]));
  // Two messages about one credit often name it differently: "IMPS transfer" and your name (CR-092).
  const payee = (t: TxnRow): SqlValue => (t["direction"] === "credit" && unnamed(ctx, t) ? null : (t["counterparty_id"] ?? null));
  const near = ctx.db
    .all<TxnRow>(
      `SELECT * FROM transactions WHERE deleted = 0 AND id != ? AND account_id = ? AND amount_paise = ? AND direction = ? AND source != 'mirror' AND ${A_PAYMENT}`,
      [id, one["account_id"] ?? null, one["amount_paise"] ?? null, one["direction"] ?? null],
    )
    .filter((o) => Math.abs(Date.parse(String(o["occurred_at"])) - at) <= MERGE_WINDOW_MS);
  const candidates = near.filter((o) => {
    const os = sourcesOf(ctx, o.id);
    return (
      // Exactly one report has a reference: two without one are as likely two purchases.
      (one["ref_no"] === null) !== (o["ref_no"] === null) &&
      (payee(one) === null || payee(o) === null || payee(one) === payee(o)) &&
      compatible(one, o) &&
      !(os.length > 0 && os.every((s) => s === "statement"))
    );
  });
  if (!candidates.length) return id;
  const other = candidates.reduce((best, c) =>
    Math.abs(Date.parse(String(c["occurred_at"])) - at) < Math.abs(Date.parse(String(best["occurred_at"])) - at) ? c : best,
  );
  // Keep the report that has the reference; otherwise the older one (ids sort by creation time).
  const rank = (t: TxnRow): string => `${t["ref_no"] === null ? 1 : 0}${t.id}`;
  let [keep, drop] = [one, other].sort((a, b) => (rank(a) < rank(b) ? -1 : 1)) as [TxnRow, TxnRow];
  if (isYours(drop)) [keep, drop] = [drop, keep];
  if (isYours(drop)) return id; // you decided about both: never delete one
  await absorb(ctx, keep, drop);
  return keep.id;
}

async function absorb(ctx: Ctx, keep: TxnRow, drop: TxnRow): Promise<void> {
  const links = ctx.db.all<{ id: string }>("SELECT id FROM transaction_sources WHERE deleted = 0 AND transaction_id = ?", [drop.id]);
  for (const l of links) await ctx.engine.upsert("transaction_sources", { id: l.id, transaction_id: keep.id });
  await ctx.engine.remove("transactions", drop.id);
  // The month you chose for it (agents/month.ts) belongs to the payment, whichever record stands for it.
  await giveMonth(ctx.engine, drop.id, keep.id);
  const codes = typeof drop["codes"] === "string" && drop["codes"] ? (JSON.parse(drop["codes"]) as string[]) : [];
  const named = payeeChosen(ctx.engine, drop.id) && !payeeChosen(ctx.engine, keep.id); // the payee you typed stays too
  const better = !payeeChosen(ctx.engine, keep.id) && drop["counterparty_id"] !== null && unnamed(ctx, keep) && !unnamed(ctx, drop); // a real name beats "IMPS transfer"
  await ctx.engine.upsert("transactions", { ...filled(keep, drop, codes), ...carried(keep, drop), ...(named || better ? { counterparty_id: drop["counterparty_id"] ?? null } : {}) });
  if (named) await keepPayee(ctx.engine, keep.id);
  // What pointed at the record that goes points at the one that stays: the other leg of a move, a marked copy.
  for (const column of ["paired_with", "duplicate_of"] as const) {
    for (const r of ctx.db.all<{ id: string }>(`SELECT id FROM transactions WHERE deleted = 0 AND ${column} = ?`, [drop.id])) {
      if (r.id !== keep.id) await ctx.engine.upsert("transactions", { id: r.id, [column]: keep.id });
    }
  }
}

const IST_OFFSET_MS = 5.5 * 3_600_000;

/** The calendar day (IST) of an instant, as YYYY-MM-DD. */
export function istDay(iso: string): string {
  return new Date(Date.parse(iso) + IST_OFFSET_MS).toISOString().slice(0, 10);
}

const dayShift = (day: string, by: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);
const onlyStatement = (sources: string[]): boolean => sources.length > 0 && sources.every((s) => s === "statement");

/** Transactions of the other side that could be the same payment as one: statement lines when
 * lines is true, else reports without a statement. A statement gives no time of day, so the
 * payment may be a day before or after. */
function counterparts(ctx: Ctx, one: TxnRow, lines: boolean): TxnRow[] {
  const day = istDay(String(one["occurred_at"]));
  const [from, to] = [dayShift(day, -1), dayShift(day, 1)];
  return ctx.db
    .all<TxnRow>(
      `SELECT * FROM transactions WHERE deleted = 0 AND id != ? AND account_id = ? AND amount_paise = ? AND direction = ? AND source != 'mirror' AND ${A_PAYMENT}`,
      [one.id, one["account_id"] ?? null, one["amount_paise"] ?? null, one["direction"] ?? null],
    )
    .filter((o) => {
      const d = istDay(String(o["occurred_at"]));
      if (d < from || d > to) return false;
      const sources = sourcesOf(ctx, o.id);
      return (lines ? onlyStatement(sources) : !sources.includes("statement")) && compatible(one, o);
    });
}

/**
 * Joins a statement line with the SMS of the same payment, only when exactly one fits on each
 * side (plan M5 D4). Returns the id that now stands for the payment.
 */
export async function mergeStatement(ctx: Ctx, id: string): Promise<string> {
  const one = ctx.engine.get("transactions", id) as TxnRow | undefined;
  if (!one || one["deleted"] === 1 || one["account_id"] === null) return id;
  const sources = sourcesOf(ctx, id);
  if (sources.includes("statement") && !onlyStatement(sources)) return id; // already joined
  const isLine = onlyStatement(sources);
  const others = counterparts(ctx, one, !isLine);
  if (others.length !== 1) return id;
  const back = counterparts(ctx, others[0]!, isLine);
  if (back.length !== 1 || back[0]!.id !== id) return id;
  const [line, report] = isLine ? [one, others[0]!] : [others[0]!, one];
  // A line you hid stays hidden, and when you decided about both, both stay. Any other label moves over with the line.
  if (line["status"] === "excluded" || report["status"] === "excluded" || (isYours(line) && isYours(report))) return id;
  await absorb(ctx, report, line); // the report has the real time
  return report.id;
}

export const onlyListed = (sources: string[]): boolean => sources.length > 0 && sources.every((s) => s === LIST_SOURCE);

/** Payments of your own list that are the same payment as this one: same amount and side, a day either side at most. A list
 * does not say the account. */
export function samePayments(ctx: Ctx, amount: number, direction: string, day: string, fits: (sources: string[]) => boolean): TxnRow[] {
  const [from, to] = [dayShift(day, -1), dayShift(day, 1)];
  return ctx.db
    .all<TxnRow>("SELECT * FROM transactions WHERE deleted = 0 AND status != 'excluded' AND amount_paise = ? AND direction = ? ORDER BY occurred_at, id", [amount, direction])
    .filter((o) => {
      const d = istDay(String(o["occurred_at"]));
      return d >= from && d <= to && fits(sourcesOf(ctx, o.id));
    })
    .sort((a, b) => Number(istDay(String(a["occurred_at"])) !== day) - Number(istDay(String(b["occurred_at"])) !== day));
}

/** A bank message or statement line of a payment that your own list already holds takes the place of the listed one.
 * When the list has several equal ones, each bank payment takes one of them. The category from the list stays. */
async function mergeListed(ctx: Ctx, id: string): Promise<void> {
  const one = ctx.engine.get("transactions", id) as TxnRow | undefined;
  if (!one || one["deleted"] === 1) return;
  const listed = samePayments(ctx, Number(one["amount_paise"]), String(one["direction"]), istDay(String(one["occurred_at"])), onlyListed).find((o) => o.id !== id);
  if (!listed || (isYours(one) && isYours(listed))) return;
  await absorb(ctx, one, listed);
}

export interface Unmatched {
  id: string;
  accountId: string;
  occurredAt: string;
  amountPaise: number;
  direction: string;
}

export interface ReconcileReport {
  statementOnly: Unmatched[];
  smsOnly: Unmatched[];
}

const COVER = "statement_cover:";

/** Remember which days a statement covers for an account (a settings row, so it syncs). */
export async function markCovered(ctx: Ctx, accountId: string, from: string, to: string): Promise<void> {
  const key = `${COVER}${accountId}`;
  const row = ctx.db.all<{ id: string; value: string }>("SELECT id, value FROM settings WHERE deleted = 0 AND key = ?", [key])[0];
  const spans = row ? (JSON.parse(row.value) as [string, string][]) : [];
  if (!spans.some(([a, b]) => a === from && b === to)) spans.push([from, to]);
  await ctx.engine.upsert("settings", { ...(row ? { id: row.id } : {}), key, value: JSON.stringify(spans) });
}

/** AC8.2: lines only one side knows. SMS count only for days an uploaded statement covers. */
export function reconcileReport(ctx: Ctx): ReconcileReport {
  const spans = new Map<string, [string, string][]>();
  for (const r of ctx.db.all<{ key: string; value: string }>("SELECT key, value FROM settings WHERE deleted = 0 AND key LIKE ?", [`${COVER}%`])) {
    spans.set(r.key.slice(COVER.length), JSON.parse(r.value) as [string, string][]);
  }
  const out: ReconcileReport = { statementOnly: [], smsOnly: [] };
  const rows = ctx.db.all<TxnRow>("SELECT * FROM transactions WHERE deleted = 0 AND account_id IS NOT NULL AND source != 'mirror' ORDER BY occurred_at DESC, id");
  for (const t of rows) {
    const sources = sourcesOf(ctx, t.id);
    const item: Unmatched = {
      id: t.id,
      accountId: String(t["account_id"]),
      occurredAt: String(t["occurred_at"]),
      amountPaise: Number(t["amount_paise"]),
      direction: String(t["direction"]),
    };
    if (onlyStatement(sources)) out.statementOnly.push(item);
    else if (!sources.includes("statement")) {
      const day = istDay(item.occurredAt);
      if ((spans.get(item.accountId) ?? []).some(([a, b]) => a <= day && day <= b)) out.smsOnly.push(item);
    }
  }
  return out;
}
