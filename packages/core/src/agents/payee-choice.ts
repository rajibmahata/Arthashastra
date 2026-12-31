// The payee you chose for one payment (agents/payee-name.ts), apart so the ledger can use it too. A settings row, because an
// older phone refuses a record with a column it does not know (decision 022).
import type { SyncEngine } from "../sync/engine";

const CHOSEN = "payee:";

/** You named the payee of this payment: reading its message again never changes it. */
export const payeeChosen = (engine: SyncEngine, id: string): boolean => engine.get("settings", CHOSEN + id)?.["deleted"] === 0;

export async function keepPayee(engine: SyncEngine, id: string): Promise<void> {
  if (!payeeChosen(engine, id)) await engine.upsert("settings", { id: CHOSEN + id, key: CHOSEN + id, value: "1" });
}
