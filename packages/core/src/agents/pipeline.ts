/** The device agents in order (docs/05): label, validate, recurring, SIP confirmation, alerts. Runs after new
 * transactions arrive, daily, and when the app opens. Safe to run again at any time. */
import type { LabelEnv } from "./label";
import { labelPending } from "./label";
import { notifyDue, raiseDueAlerts, type Notifier } from "./alerts";
import { confirmSips } from "./portfolio";
import { detectRecurring } from "./recurring";
import { validate } from "./validate";

export interface PipelineReport {
  labelled: number;
  review: number;
  series: number;
  alertsRaised: number;
  shown: number;
}

export async function runPipeline(env: LabelEnv, notifier: Notifier, now: number): Promise<PipelineReport> {
  const labels = await labelPending(env);
  const validated = await validate(env, now);
  const recurring = await detectRecurring(env, now);
  await confirmSips(env, now);
  const dues = await raiseDueAlerts(env, now);
  const shown = await notifyDue(env, notifier, now);
  return {
    labelled: labels.labelled,
    review: labels.review,
    series: recurring.series,
    alertsRaised: validated + recurring.priceChanges + dues,
    shown,
  };
}
