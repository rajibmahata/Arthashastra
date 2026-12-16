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
import type { ProcessApi, StatementLineIn, StatementRequest } from "./process-api";

export interface StatementEnv {
  db: SqlDb;
  engine: SyncEngine;
  api: ProcessApi;
}

export interface StatementReport {
  lines: number;
  /** Lines seen before (same source_hash). */
  known: number;
  created: number;
  /** Lines that joined an SMS transaction. */
  merged: number;
  periodFrom: string;
  periodTo: string;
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

/** Upload a statement for an account and record its lines. Safe to repeat. */
export async function importStatement(env: StatementEnv, accountId: string, req: StatementRequest): Promise<StatementReport> {
  const result = await env.api.statement(req);
  const report: StatementReport = {
    lines: result.lines.length,
    known: 0,
    created: 0,
    merged: 0,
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
