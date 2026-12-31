import type { Row } from "../db/types";
import type { SyncEngine } from "../sync/engine";

/** No label: the app labels the payment again. */
export const UNLABELLED = { flow_type: null, category_id: null, subcategory_id: null, rule_id: null, confidence: null, label_source: null, status: "auto" };

/** Take a label back. Your own label beats an automatic one in sync, so other devices would keep it. One write that says
 * "you cleared it" goes first; after that anything can replace it. */
export async function clearLabel(engine: SyncEngine, id: string, patch: Row = {}): Promise<void> {
  const row = engine.get("transactions", id);
  if (row?.["label_source"] === "user" && row["category_id"] !== null) await engine.upsert("transactions", { id, ...UNLABELLED, label_source: "user" });
  await engine.upsert("transactions", { id, ...UNLABELLED, ...patch });
}
