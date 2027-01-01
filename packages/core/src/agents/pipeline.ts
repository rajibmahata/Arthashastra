/** The device agents in order (docs/05): label, validate, recurring, SIP confirmation, alerts. Runs after new
 * transactions arrive, daily, and when the app opens. Safe to run again at any time. */
import type { LabelEnv } from "./label";
import { labelPending } from "./label";
import { labelCardCredits } from "./card-credits";
import { countBillsOnce, labelCardBills } from "./card-bills";
import { applyCashTracking, cashTracking } from "./cash";
import { markTwinMessages } from "./duplicates";
import { notifyDue, raiseDueAlerts, type Notifier } from "./alerts";
import { fixCardAccounts } from "./liabilities";
import { markSavedAlerts } from "./not-payment";
import { mergeMirrors, pairOwnMoves, repairMoves } from "./own-moves";
import { dropPayeeNotes, labelOwnAccountMoves, mirrorNamedAccounts } from "./own-accounts";
import { labelOwnNameMoves } from "./own-name";
import { confirmSips } from "./portfolio";
import { detectRecurring } from "./recurring";
import { labelLentBack, labelReturned } from "./returns";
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
  await fixCardAccounts(env); // a credit card is owed, never money in the bank
  await markSavedAlerts(env); // before any label: an alert that an older version saved is not a payment
  await dropPayeeNotes(env); // "your payment was credited to A/c XX4444" is not money in
  await repairMoves(env); // a side whose other side is something else now
  await mergeMirrors(env); // a side you named that its bank has reported since
  await labelOwnNameMoves(env); // money from or to your own name: a move between your accounts, before any other label
  await labelOwnAccountMoves(env); // to an account of yours, or from a UPI ID proved to be yours
  await labelCardCredits(env); // a bill payment or a refund on a card is never income
  await labelLentBack(env); // before the returns: money you lent is not a failed payment
  await labelReturned(env);
  const labels = await labelPending(env);
  const bills = await labelCardBills(env); // only what nothing else could label
  await markTwinMessages(env); // the same message delivered twice counts once
  if (cashTracking(env.db)) await applyCashTracking(env); // ATM withdrawals are cash in hand, not spending
  const moves = await pairOwnMoves(env); // after labels: a match overrides a rule label, never your own
  if (moves.paired > 0) await labelOwnAccountMoves(env); // a reference may just have proved a UPI ID
  await mirrorNamedAccounts(env, now);
  await countBillsOnce(env); // the bank and the card report one bill
  const validated = await validate(env, now);
  const recurring = await detectRecurring(env, now);
  await confirmSips(env, now);
  const dues = await raiseDueAlerts(env, now);
  const shown = await notifyDue(env, notifier, now);
  return {
    labelled: labels.labelled + bills,
    review: labels.review - bills,
    paired: moves.paired,
    series: recurring.series,
    alertsRaised: validated + recurring.priceChanges + dues,
    shown,
  };
}
