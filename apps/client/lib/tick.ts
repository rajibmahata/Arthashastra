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
