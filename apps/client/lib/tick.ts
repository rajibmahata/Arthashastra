import type { LabelEnv } from "@arthashastra/core/src/agents/label";
import { runPipeline, type PipelineReport } from "@arthashastra/core/src/agents/pipeline";
import { importSms } from "./sms";
import { notifier } from "./notifier";

/** What runs when the app opens: new bank messages (Android), then label, check, find patterns, raise and show alerts. */
export async function openingTick(env: LabelEnv, email: string, now: () => number): Promise<PipelineReport> {
  try {
    await importSms(env, email, now());
  } catch {
    // no network or a parser outage: the messages are read again next time (idempotent)
  }
  return runPipeline(env, notifier, now());
}
