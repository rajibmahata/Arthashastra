import { notifyDue } from "@arthashastra/core/src/agents/alerts";
import { istDay } from "@arthashastra/core/src/agents/ledger";
import { detectRecurring, markRecurringPaid, undoPaid, type BeforePaid } from "@arthashastra/core/src/agents/recurring";
import type { SqlDb } from "@arthashastra/core/src/db/types";
import type { SyncEngine } from "@arthashastra/core/src/sync/engine";
import { notifier } from "./notifier";

interface Env {
  db: SqlDb;
  engine: SyncEngine;
}

/** Works out the due dates again and hands the phone the new reminders, so one for a paid bill does not come. */
export async function followBills(env: Env, now: number): Promise<void> {
  await detectRecurring(env, now);
  await notifyDue(env, notifier, now);
}

export async function payBill(env: Env, id: string, now: number): Promise<BeforePaid> {
  const before = await markRecurringPaid(env, id, istDay(new Date(now).toISOString()));
  await followBills(env, now);
  return before;
}

export async function takeBack(env: Env, before: BeforePaid, now: number): Promise<void> {
  await undoPaid(env, before);
  await followBills(env, now);
}
