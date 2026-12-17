/**
 * sms-sync: read the phone inbox in pages, keep only what capture accepts, remember how far we got.
 * The cursor is only a shortcut. Everything is idempotent by source_hash, so a lost cursor means a longer read, never a duplicate (AC2.2).
 */
import { captureSms, emptyReport, type CaptureEnv, type CaptureReport } from "./capture";

export interface InboxReader {
  readInbox(sinceMs: number, limit: number): Promise<{ sender: string; body: string; receivedAtMs: number }[]>;
}
export interface Cursor {
  get(): Promise<number | null>;
  set(ms: number): Promise<void>;
}

export const HISTORY_DAYS = 90;
export const PAGE = 500;

export interface InboxReport extends CaptureReport {
  read: number;
}

/** First run: the last HISTORY_DAYS days (AC2.3). After that: what arrived since the cursor. */
export async function syncInbox(env: CaptureEnv, reader: InboxReader, cursor: Cursor, now: number): Promise<InboxReport> {
  const total: InboxReport = { ...emptyReport(), read: 0 };
  let since = (await cursor.get()) ?? now - HISTORY_DAYS * 86_400_000;
  for (;;) {
    const page = await reader.readInbox(since, PAGE);
    if (page.length === 0) break;
    const r = await captureSms(
      env,
      page.map((m) => ({ sender: m.sender, body: m.body, receivedAt: new Date(m.receivedAtMs).toISOString() })),
    );
    total.read += page.length;
    for (const k of ["dropped", "scam", "known", "created", "merged", "ignored", "failed"] as const) total[k] += r[k];
    since = Math.max(...page.map((m) => m.receivedAtMs));
    await cursor.set(since);
    if (page.length < PAGE) break;
  }
  return total;
}
