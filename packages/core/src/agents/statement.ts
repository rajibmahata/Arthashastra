/**
 * statement: the lines of an uploaded statement become transactions (docs/05; plan M5).
 *
 * The file goes to the stateless /process/statement and back as lines. Each line has a
 * source_hash over the account, the line and its position among equal lines, so uploading the
 * same statement again adds nothing and two equal lines both count (D3).
 */
import { sha256Hex } from "../crypto/index";
import type { SqlDb } from "../db/types";
import type { SyncEngine } from "../sync/engine";
import { markCovered, mergeStatement, recordParsed } from "./ledger";
import type { ProcessApi, StatementAccountHint, StatementLineIn, StatementRequest } from "./process-api";

export interface StatementEnv {
  db: SqlDb;
  engine: SyncEngine;
  api: ProcessApi;
}

export interface StatementReport {
  /** The account the lines went to. */
  accountId: string;
  /** The app added this account from the statement header; the owner can keep, change or delete it. */
  accountAdded: boolean;
  lines: number;
  /** Lines seen before (same source_hash). */
  known: number;
  created: number;
  /** Lines that joined an SMS transaction. */
  merged: number;
  periodFrom: string;
  periodTo: string;
  /** Other accounts the file held (such as a loan), left out of this import, and how many lines they had. */
  otherAccounts: number;
  otherLines: number;
}

export async function lineHash(accountId: string, line: StatementLineIn, occurrence: number): Promise<string> {
  const identity = JSON.stringify([
    accountId,
    line.ref_no,
    line.occurred_at.slice(0, 10),
    line.amount_paise,
    line.direction,
    line.narration.split(/\s+/).filter(Boolean).join(" ").toUpperCase(),
    line.balance_after_paise,
  ]);
  return sha256Hex(`statement\n${identity}\n${occurrence}`);
}

const isKnown = (db: SqlDb, hash: string): boolean =>
  db.all("SELECT 1 FROM transaction_sources WHERE deleted = 0 AND source_hash = ?", [hash]).length > 0;

/** The statement header did not say which account it is for. Nothing was recorded; the owner picks one. */
export class NeedAccount extends Error {
  constructor(readonly hint: StatementAccountHint | null) {
    super("need-account");
  }
}

/** The statement header names a different account from the one chosen. Nothing was recorded. */
export class AccountMismatch extends Error {
  constructor(
    readonly hint: StatementAccountHint,
    readonly chosenLast4: string,
  ) {
    super("account-mismatch");
  }
}

const words = (name: string): string =>
  name
    .toLowerCase()
    .replace(/\b(bank|banking|limited|ltd|of|and|the|india|n\.?a\.?)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const OTHER_PRODUCT = new Set(["card", "cards", "payments", "small", "finance", "securities", "mutual", "fund", "amex"]);

/** "HDFC Bank" and "HDFC" are one bank, "Kotak" and "Kotak Mahindra Bank" too; "SBI" and "SBI Card" are not. */
export function sameBank(a: string, b: string): boolean {
  const x = words(a).split(" ").filter(Boolean);
  const y = words(b).split(" ").filter(Boolean);
  if (x.length === 0 || y.length === 0) return false;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  if (!short.every((w, i) => long[i] === w)) return false;
  return long.slice(short.length).every((w) => !OTHER_PRODUCT.has(w));
}

interface Found {
  id: string;
  added: boolean;
}

/** The account a statement belongs to, by its header: reuse a matching account or add one for the owner to keep or
 * delete (decision 009). Null when the header does not say, or the owner deleted that account before. */
async function accountFromHint(env: StatementEnv, hint: StatementAccountHint | undefined): Promise<Found | null> {
  if (!hint) return null;
  const kinds = hint.kind === "card" ? ["card"] : ["bank", "wallet"];
  const rows = env.db.all<{ id: string; institution: string; last4: string | null }>(
    `SELECT id, institution, last4 FROM accounts WHERE deleted = 0 AND kind IN (${kinds.map(() => "?").join(",")})`,
    kinds,
  );
  const bankFits = (r: { institution: string }): boolean => hint.bank === null || sameBank(hint.bank, r.institution);
  const exact = rows.filter((r) => hint.last4 !== null && r.last4 === hint.last4 && bankFits(r));
  if (exact.length === 1) return { id: exact[0]!.id, added: false };
  if (exact.length > 1) return null;
  // No account has these digits: an account you added with only the bank name is the one, and it gets the digits.
  const unnumbered = hint.bank === null ? [] : rows.filter((r) => r.last4 === null && bankFits(r));
  if (exact.length === 0 && unnumbered.length === 1 && hint.last4 !== null) {
    await env.engine.upsert("accounts", { id: unnumbered[0]!.id, last4: hint.last4 });
    return { id: unnumbered[0]!.id, added: false };
  }
  if (hint.last4 === null && hint.bank !== null) {
    const byBank = rows.filter(bankFits);
    if (byBank.length === 1) return { id: byBank[0]!.id, added: false };
  }
  if (unnumbered.length > 0 || hint.bank === null || hint.last4 === null) return null;
  const refused = env.db.all("SELECT 1 FROM ignored_accounts WHERE deleted = 0 AND institution = ? AND last4 = ? AND kind = ?", [
    hint.bank,
    hint.last4,
    hint.kind,
  ]);
  if (refused.length > 0) return null;
  const id = await env.engine.upsert("accounts", {
    kind: hint.kind,
    institution: hint.bank,
    last4: hint.last4,
    is_own: 1,
    source: "statement",
    needs_review: 1,
  });
  return { id, added: true };
}

export interface StatementOptions {
  /** Import even if the statement names a different account from the chosen one. */
  confirmMismatch?: boolean;
}

/** Upload a statement and record its lines. Pass the account, or null to read it from the statement header.
 * Throws NeedAccount (header does not say) or AccountMismatch (header differs from the chosen account) before
 * recording anything. Safe to repeat. */
export async function importStatement(
  env: StatementEnv,
  chosenId: string | null,
  req: StatementRequest,
  options: StatementOptions = {},
): Promise<StatementReport> {
  const result = await env.api.statement(req);
  const hint = result.account_hint;
  let accountId: string;
  let accountAdded = false;
  if (chosenId === null) {
    const found = await accountFromHint(env, hint);
    if (found === null) throw new NeedAccount(hint ?? null);
    accountId = found.id;
    accountAdded = found.added;
  } else {
    accountId = chosenId;
    const chosenLast4 = env.engine.get("accounts", chosenId)?.["last4"];
    if (hint?.last4 && typeof chosenLast4 === "string" && chosenLast4 !== hint.last4 && !options.confirmMismatch) {
      throw new AccountMismatch(hint, chosenLast4);
    }
  }
  const report: StatementReport = {
    accountId,
    accountAdded,
    lines: result.lines.length,
    known: 0,
    created: 0,
    merged: 0,
    otherAccounts: result.other_sections ?? 0,
    otherLines: result.other_lines ?? 0,
    periodFrom: result.period_from,
    periodTo: result.period_to,
  };
  const seen = new Map<string, number>();
  for (const line of result.lines) {
    const identity = await lineHash(accountId, line, 0);
    const occurrence = (seen.get(identity) ?? 0) + 1;
    seen.set(identity, occurrence);
    const hash = await lineHash(accountId, line, occurrence);
    if (isKnown(env.db, hash)) {
      report.known += 1;
      continue;
    }
    const out = await recordParsed(
      env,
      {
        amount_paise: line.amount_paise,
        direction: line.direction,
        mode: line.mode,
        account_last4: null,
        account_kind: "bank",
        counterparty_raw: line.counterparty_raw,
        ref_no: line.ref_no,
        balance_after_paise: line.balance_after_paise,
        occurred_at: line.occurred_at,
        codes: line.codes,
      },
      { source: "statement", sourceHash: hash, header: null, accountId },
    );
    if (out.created) report.created += 1;
    else report.merged += 1;
  }
  await markCovered(env, accountId, result.period_from, result.period_to);
  await reconcileStatement(env, accountId);
  return report;
}

/** Join statement-only transactions of an account with SMS of the same payments. Runs after an
 * upload, and again when late SMS arrive. */
export async function reconcileStatement(env: Pick<StatementEnv, "db" | "engine">, accountId: string): Promise<number> {
  const ids = env.db
    .all<{ id: string }>("SELECT id FROM transactions WHERE deleted = 0 AND account_id = ? ORDER BY occurred_at, id", [accountId])
    .map((r) => r.id);
  let joined = 0;
  for (const id of ids) {
    if (env.engine.get("transactions", id)?.["deleted"] === 1) continue;
    if ((await mergeStatement(env, id)) !== id) joined += 1;
  }
  return joined;
}
