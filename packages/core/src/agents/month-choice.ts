// The stored choice of the month a payment counts in (agents/month.ts), apart so the ledger can use it too.
import type { SyncEngine } from "../sync/engine";
import { COUNTS_AT_ID } from "../views/flow";

export function monthChoice(engine: SyncEngine, id: string): string | null {
  const r = engine.get("settings", COUNTS_AT_ID + id);
  return r && r["deleted"] === 0 && typeof r["value"] === "string" ? r["value"] : null;
}

export async function setMonthChoice(engine: SyncEngine, id: string, at: string): Promise<void> {
  await engine.upsert("settings", { id: COUNTS_AT_ID + id, key: COUNTS_AT_ID + id, value: at });
}

export async function clearMonthChoice(engine: SyncEngine, id: string): Promise<void> {
  if (monthChoice(engine, id) !== null) await engine.remove("settings", COUNTS_AT_ID + id);
}

/** Two records are one payment: the choice made on the one that goes is kept on the one that stays. */
export async function giveMonth(engine: SyncEngine, from: string, to: string): Promise<boolean> {
  const at = monthChoice(engine, from);
  if (at === null) return false;
  await setMonthChoice(engine, to, at);
  await clearMonthChoice(engine, from);
  return true;
}
