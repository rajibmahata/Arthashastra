/** The device agents in order (docs/05): label, validate, recurring, SIP confirmation, alerts. Runs after new
 * transactions arrive, daily, and when the app opens. Safe to run again at any time. */
import type { LabelEnv } from "./label";
import { labelPending } from "./label";
import { labelCardCredits } from "./card-credits";
import { applyCashTracking, cashTracking } from "./cash";
import { markTwinMessages } from "./duplicates";
import { notifyDue, raiseDueAlerts, type Notifier } from "./alerts";
import { pairOwnMoves } from "./own-moves";
import { labelOwnNameMoves } from "./own-name";
import { confirmSips } from "./portfolio";
import { detectRecurring } from "./recurring";
import { validate } from "./validate";

export interface PipelineReport {
  labelled: number;
  review: number;
  /** Moves between your own accounts found this run (not spending, not income). */
  paired: number;
  series: number;
  alertsRaised: number;
  shown: number;
}

export async function runPipeline(env: LabelEnv, notifier: Notifier, now: number): Promise<PipelineReport> {
  await labelOwnNameMoves(env); // money from or to your own name: a move between your accounts, before any other label
  await labelCardCredits(env); // a bill payment or a refund on a card is never income
  const labels = await labelPending(env);
  await markTwinMessages(env); // the same message delivered twice counts once
  if (cashTracking(env.db)) await applyCashTracking(env); // ATM withdrawals are cash in hand, not spending
  const moves = await pairOwnMoves(env); // after labels: a match overrides a rule label, never your own
  const validated = await validate(env, now);
  const recurring = await detectRecurring(env, now);
  await confirmSips(env, now);
  const dues = await raiseDueAlerts(env, now);
  const shown = await notifyDue(env, notifier, now);
  return {
    labelled: labels.labelled,
    review: labels.review,
    paired: moves.paired,
    series: recurring.series,
    alertsRaised: validated + recurring.priceChanges + dues,
    shown,
  };
}
