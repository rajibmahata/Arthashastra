/**
 * Background run for new bank messages (Android, app closed). Written to cost almost nothing when
 * there is nothing to do:
 *
 * - Reading the phone inbox since the last position is a local lookup. No new message, no network.
 * - Messages that are not from a bank, or that are one time codes, are dropped on the phone before
 *   any call (capture does this), so they cost no network either.
 * - The session token (a network call) is asked for only when the first real call needs it, and only
 *   once per run.
 * - The sync (push and pull) runs only when something new was recorded, and once.
 * - Every failure is swallowed: nothing is lost, because reading is idempotent and the position only
 *   moves after a message was handled. The next run, or the next time the app opens, picks it up.
 */
import type { LabelEnv } from "./label";
import { runPipeline, type PipelineReport } from "./pipeline";
import type { Notifier } from "./alerts";
import type { InboxReport } from "./sms-sync";

export interface BackgroundSmsDeps {
  /** Reads new messages and records the bank ones (the phone side importSms). Null: no SMS permission. */
  importSms(env: LabelEnv, now: number): Promise<InboxReport | null>;
  notifier: Notifier;
}

export interface BackgroundSmsReport {
  /** Messages read from the inbox since the last position. */
  read: number;
  /** New transactions recorded. */
  recorded: number;
  /** Whether the sync ran and succeeded. */
  synced: boolean;
  pipeline: PipelineReport | null;
}

/** A token getter that asks once, on first use. A run that never calls the server never asks. */
export function lazyToken(fetchToken: () => Promise<string | null>): () => Promise<string> {
  let pending: Promise<string> | null = null;
  return () => (pending ??= fetchToken().then((t) => t ?? ""));
}

export async function backgroundSms(env: LabelEnv, deps: BackgroundSmsDeps, now: number): Promise<BackgroundSmsReport> {
  const none: BackgroundSmsReport = { read: 0, recorded: 0, synced: false, pipeline: null };
  let report: InboxReport | null;
  try {
    report = await deps.importSms(env, now);
  } catch {
    return none; // offline or a parser outage: read again next time
  }
  if (!report) return none;
  const recorded = report.created + report.merged;
  if (recorded === 0 && !report.bills) return { ...none, read: report.read };
  const pipeline = await runPipeline(env, deps.notifier, now).catch(() => null);
  let synced = false;
  try {
    await env.engine.sync();
    synced = true;
  } catch {
    // The records are safe in the local database and in the outbox; the next sync sends them.
  }
  return { read: report.read, recorded, synced, pipeline };
}
