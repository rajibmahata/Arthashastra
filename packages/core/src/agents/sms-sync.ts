/**
 * sms-sync: read the phone inbox in pages, keep only what capture accepts, remember how far we got.
 * The cursor is only a shortcut. Everything is idempotent by source_hash, so a lost cursor means a longer read, never a duplicate (AC2.2).
 */
import { captureSms, emptyReport, emptyReread, rereadSms, retryFailedSms, type CaptureEnv, type CaptureReport, type RereadReport } from "./capture";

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
/** Marker in device_flags: the inbox was read once more for the bills in messages that an older version set aside (CR-099). */
export const BILLS_BACKFILL = "bill_notices_backfill";

const flagged = (env: CaptureEnv, key: string): boolean => env.db.all("SELECT 1 FROM device_flags WHERE key = ?", [key]).length > 0;

function needsBackfill(env: CaptureEnv): boolean {
  if (!flagged(env, BILLS_BACKFILL)) return true;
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
    if (r.bills) total.bills = (total.bills ?? 0) + r.bills;
    since = Math.max(...page.map((m) => m.receivedAtMs));
    await cursor.set(Math.max(since, saved ?? 0));
    if (page.length < PAGE) break;
  }
  // Any complete read from here on keeps the text of what it records, so the backfill is never needed again.
  if (backfill || saved === null) for (const key of [SOURCE_BACKFILL, BILLS_BACKFILL]) env.db.run("INSERT OR REPLACE INTO device_flags (key, value) VALUES (?, ?)", [key, new Date(now).toISOString()]);
  return total;
}

export interface RereadInboxReport extends RereadReport {
  read: number;
}

/**
 * "Read messages again" (CR-045): the last HISTORY_DAYS days of the inbox, from the start, with the current parsers.
 * New messages are recorded, messages that were not understood are tried again, and recorded payments get what the
 * first reading missed. Then the failed messages older than that window are tried again too. The cursor only moves
 * forward, so the next normal read starts where it would have.
 */
export async function rereadInbox(env: CaptureEnv, reader: InboxReader, cursor: Cursor, now: number): Promise<RereadInboxReport> {
  const total: RereadInboxReport = { ...emptyReread(), read: 0 };
  const handled = new Set<string>();
  const saved = await cursor.get();
  let since = now - HISTORY_DAYS * 86_400_000;
  const add = (r: CaptureReport | RereadReport): void => {
    for (const k of ["dropped", "scam", "known", "created", "merged", "ignored", "failed"] as const) total[k] += r[k];
    if ("updated" in r) total.updated += r.updated;
    if (r.bills) total.bills = (total.bills ?? 0) + r.bills;
  };
  for (;;) {
    const page = await reader.readInbox(since, PAGE);
    if (page.length === 0) break;
    add(await rereadSms(env, page.map((m) => ({ sender: m.sender, body: m.body, receivedAt: new Date(m.receivedAtMs).toISOString() })), handled));
    total.read += page.length;
    since = Math.max(...page.map((m) => m.receivedAtMs));
    await cursor.set(Math.max(since, saved ?? 0));
    if (page.length < PAGE) break;
  }
  add(await retryFailedSms(env, handled));
  return total;
}
