import type { LabelEnv } from "@arthashastra/core/src/agents/label";
import { runPipeline, type PipelineReport } from "@arthashastra/core/src/agents/pipeline";
import { pullInbox, registerInboxKey, type InboxEnv } from "@arthashastra/core/src/inbox/index";
import { importSms, publishBankHeaders } from "./sms";
import { notifier } from "./notifier";

/** What runs when the app opens: new bank messages (Android), then label, check, find patterns, raise and show alerts. */
export async function openingTick(env: LabelEnv, email: string, now: () => number, inbox?: InboxEnv): Promise<PipelineReport> {
  if (inbox) {
    try {
      await registerInboxKey(inbox.api, inbox.dk); // public half only; safe to repeat
      await pullInbox(inbox); // messages an iPhone Shortcut forwarded
    } catch {
      // offline: collected next time (idempotent)
    }
  }
  publishBankHeaders(); // so the text receiver knows which senders to wake for
  try {
    await importSms(env, email, now());
  } catch {
    // no network or a parser outage: the messages are read again next time (idempotent)
  }
  return runPipeline(env, notifier, now());
}

/** Only the texts that arrived since the last look, while you wait for the reply of a bank. Says whether anything was new. */
export async function newMessages(env: LabelEnv, email: string, now: () => number): Promise<boolean> {
  const r = await importSms(env, email, now());
  if (!r || r.created + r.merged + r.ignored + r.failed === 0) return false;
  if (r.created + r.merged + (r.bills ?? 0) > 0) await runPipeline(env, notifier, now());
  return true;
}
