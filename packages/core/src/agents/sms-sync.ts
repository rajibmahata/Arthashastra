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

/** Marker in device_flags: the inbox was read once more to find the messages of payments recorded before v6. */
export const SOURCE_BACKFILL = "sms_source_backfill";

function needsBackfill(env: CaptureEnv): boolean {
  if (env.db.all("SELECT 1 FROM device_flags WHERE key = ?", [SOURCE_BACKFILL]).length > 0) return false;
  return env.db.all("SELECT 1 FROM transaction_sources WHERE deleted = 0 AND source = 'sms' LIMIT 1").length > 0;
}

export interface InboxReport extends CaptureReport {
  read: number;
}

/** First run: the last HISTORY_DAYS days (AC2.3). After that: what arrived since the cursor. */
export async function syncInbox(env: CaptureEnv, reader: InboxReader, cursor: Cursor, now: number): Promise<InboxReport> {
  const total: InboxReport = { ...emptyReport(), read: 0 };
  // Once per device: read the history again so older payments get their message (known ones are not sent anywhere).
  const backfill = needsBackfill(env);
  const saved = await cursor.get();
  let since = saved === null || backfill ? now - HISTORY_DAYS * 86_400_000 : saved;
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
    await cursor.set(Math.max(since, saved ?? 0));
    if (page.length < PAGE) break;
  }
  // Any complete read from here on keeps the text of what it records, so the backfill is never needed again.
  if (backfill || saved === null) env.db.run("INSERT OR REPLACE INTO device_flags (key, value) VALUES (?, ?)", [SOURCE_BACKFILL, new Date(now).toISOString()]);
  return total;
}
