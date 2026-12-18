/**
 * capture: bank SMS in, transactions out (docs/05 agent 1; plan M4).
 *
 * The phone filters first (bank senders only, no one time codes), sends the rest to the
 * stateless /process/sms, and records the answer. Everything is idempotent by source_hash.
 * A message the server cannot parse stays on this device (table sms_log, never synced) and is
 * tried again after a template update.
 */
import { sha256Hex } from "../crypto/index";
import type { SqlDb } from "../db/types";
import type { SyncEngine } from "../sync/engine";
import { recordParsed } from "./ledger";
import { SMS_BATCH, type ProcessApi, type SmsResult } from "./process-api";
import { bankHeader, headerCode, isOtp, isScam } from "./sms-filter";

export interface SmsMessage {
  sender: string;
  body: string;
  /** ISO 8601 with offset, or anything Date can read. */
  receivedAt: string;
}

export interface CaptureEnv {
  db: SqlDb;
  engine: SyncEngine;
  api: ProcessApi;
}

export interface CaptureReport {
  /** Dropped on the phone: not a bank sender, or a one time code. */
  dropped: number;
  /** Messages from a bank sender that look like a scam or phishing attempt: counted, never kept. */
  scam: number;
  /** Seen before (same source_hash). */
  known: number;
  created: number;
  merged: number;
  ignored: number;
  failed: number;
}

export const emptyReport = (): CaptureReport => ({ dropped: 0, scam: 0, known: 0, created: 0, merged: 0, ignored: 0, failed: 0 });

export async function sourceHash(m: SmsMessage): Promise<string> {
  const at = new Date(m.receivedAt).toISOString();
  return sha256Hex(`sms\n${m.sender.toUpperCase()}\n${at}\n${m.body}`);
}

export const isKnown = (db: SqlDb, hash: string): boolean =>
  db.all("SELECT 1 FROM sms_log WHERE source_hash = ?", [hash]).length > 0 ||
  db.all("SELECT 1 FROM transaction_sources WHERE deleted = 0 AND source_hash = ?", [hash]).length > 0;

const ACCOUNT_NUMBER = /\b((?:a\/?c|acct|account|card)(?:\s*(?:no|number|ending|ending\s+with))?\.?[\s:#-]*)(\d[\d -]{7,}\d)/gi;

/** A long account or card number in a message becomes XX and its last 4 digits (rule 4: never a full number). */
export function maskAccountNumbers(body: string): string {
  return body.replace(ACCOUNT_NUMBER, (whole, prefix: string, digits: string) => {
    const only = digits.replace(/\D/g, "");
    return only.length >= 9 ? `${prefix}XX${only.slice(-4)}` : whole;
  });
}

/** Keep the message behind a recorded transaction, on this device only, so the owner can check it later. */
export function keepSource(db: SqlDb, hash: string, m: { sender: string; body: string }, at: string): void {
  db.run("INSERT OR IGNORE INTO sms_source (source_hash, sender, body, received_at) VALUES (?, ?, ?, ?)", [
    hash,
    m.sender.toUpperCase(),
    maskAccountNumbers(m.body),
    at,
  ]);
}

const recordedFrom = (db: SqlDb, hash: string): boolean =>
  db.all("SELECT 1 FROM transaction_sources WHERE deleted = 0 AND source_hash = ?", [hash]).length > 0;

function logIgnored(db: SqlDb, hash: string, reason: string, receivedAt: string): void {
  db.run(
    "INSERT OR REPLACE INTO sms_log (source_hash, status, reason, sender, body, received_at) VALUES (?, 'ignored', ?, NULL, NULL, ?)",
    [hash, reason, receivedAt],
  );
}

interface Item {
  hash: string;
  message: SmsMessage;
  at: string;
  header: string;
}

async function apply(env: CaptureEnv, items: Item[], results: SmsResult[], report: CaptureReport, retry: boolean): Promise<void> {
  const byIndex = new Map(results.map((r) => [r.index, r]));
  for (const [i, item] of items.entries()) {
    const r = byIndex.get(i);
    if (!r) throw new Error("the server answered for fewer messages than were sent");
    if (r.status === "parsed" && r.transaction) {
      const out = await recordParsed(env, r.transaction, { source: "sms", sourceHash: item.hash, header: item.header });
      keepSource(env.db, item.hash, item.message, item.at);
      if (retry) env.db.run("DELETE FROM sms_log WHERE source_hash = ?", [item.hash]);
      if (out.created) report.created += 1;
      else report.merged += 1;
    } else if (r.status === "failed") {
      // Keep the body, on this device only, for a retry after a template update.
      env.db.run(
        `INSERT INTO sms_log (source_hash, status, reason, sender, body, received_at) VALUES (?, 'failed', ?, ?, ?, ?)
         ON CONFLICT(source_hash) DO UPDATE SET reason = excluded.reason, attempts = attempts + 1`,
        [item.hash, r.reason ?? "unknown", item.message.sender, item.message.body, item.at],
      );
      report.failed += 1;
    } else {
      logIgnored(env.db, item.hash, r.reason ?? r.status, item.at);
      report.ignored += 1;
    }
  }
}

async function send(env: CaptureEnv, items: Item[], report: CaptureReport, retry: boolean): Promise<void> {
  for (let start = 0; start < items.length; start += SMS_BATCH) {
    const chunk = items.slice(start, start + SMS_BATCH);
    const results = await env.api.sms(chunk.map((c) => ({ sender: c.message.sender, body: c.message.body, received_at: c.at })));
    await apply(env, chunk, results, report, retry);
  }
}

/** Process new messages. Safe to call again with the same messages (AC2.2). */
export async function captureSms(env: CaptureEnv, messages: SmsMessage[]): Promise<CaptureReport> {
  const report = emptyReport();
  const items: Item[] = [];
  const seen = new Set<string>();
  for (const message of messages) {
    const header = bankHeader(message.sender);
    if (header === null || isOtp(message.body)) {
      report.dropped += 1;
      continue;
    }
    if (isScam(message.body)) {
      report.scam += 1; // never stored, never sent: only counted
      continue;
    }
    const hash = await sourceHash(message);
    if (seen.has(hash) || isKnown(env.db, hash)) {
      // A payment recorded before its text was kept (or on another device) gets its message now.
      if (recordedFrom(env.db, hash)) keepSource(env.db, hash, message, new Date(message.receivedAt).toISOString());
      report.known += 1;
      continue;
    }
    seen.add(hash);
    items.push({ hash, message, at: new Date(message.receivedAt).toISOString(), header: headerCode(header) });
  }
  await send(env, items, report, false);
  return report;
}

/** Try the failed messages again, for example after the server parsers were updated. */
export async function retryFailedSms(env: CaptureEnv): Promise<CaptureReport> {
  const report = emptyReport();
  const rows = env.db.all<{ source_hash: string; sender: string; body: string; received_at: string }>(
    "SELECT source_hash, sender, body, received_at FROM sms_log WHERE status = 'failed' ORDER BY received_at",
  );
  const items: Item[] = rows.flatMap((r) => {
    const header = bankHeader(r.sender);
    return header === null
      ? []
      : [{ hash: r.source_hash, message: { sender: r.sender, body: r.body, receivedAt: r.received_at }, at: r.received_at, header: headerCode(header) }];
  });
  await send(env, items, report, true);
  return report;
}

/** Delete the text of failed messages older than maxAgeDays (a retention limit, plan M4 D6). */
export function purgeFailedSms(db: SqlDb, now: number, maxAgeDays = 90): number {
  const cutoff = new Date(now - maxAgeDays * 86_400_000).toISOString();
  const n = db.all<{ n: number }>("SELECT count(*) AS n FROM sms_log WHERE status = 'failed' AND received_at < ?", [cutoff])[0]!.n;
  db.run("DELETE FROM sms_log WHERE status = 'failed' AND received_at < ?", [cutoff]);
  return n;
}
