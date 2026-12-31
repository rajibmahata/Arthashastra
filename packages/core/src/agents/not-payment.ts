/**
 * not-payment: a message that only tells about a payment, such as an autopay alert, is not an expense, not income and in no
 * category (CR-083, decision 025).
 *
 * New alerts are never recorded (sms/parse.ts). This is for the ones already saved as payments, found by reading their
 * message again, and for anything you mark yourself. The record is kept, crossed out in Activity: status "excluded"
 * without `duplicate_of`. Its label stays on it, so putting it back restores what it was. Its message stays known, so
 * reading messages again does not bring it back. Your "it is a payment" is a settings row, so no device marks it again.
 */
import type { SqlDb } from "../db/types";
import { parseSms } from "../sms/parse";
import type { SyncEngine } from "../sync/engine";
import { UNLABELLED } from "./label-clear";
import { MIRROR_SOURCE, NOT_OWN, repairMoves } from "./own-moves";

export interface NotPaymentEnv {
  db: SqlDb;
  engine: SyncEngine;
}

const REAL = "payment.real:";
/** Marker in device_flags: the saved messages were checked for alerts with the reader of CR-083. */
export const ALERTS_CHECKED = "saved_alerts_checked";

const saidReal = (engine: SyncEngine, id: string): boolean => engine.get("settings", REAL + id)?.["deleted"] === 0;

/** Does the message only announce a payment that is still to come? */
export function isAlert(body: string, receivedAt: string): boolean {
  const r = parseSms(body, receivedAt);
  return r.status === "ignored" && r.reason === "upcoming";
}

async function exclude(env: NotPaymentEnv, id: string): Promise<void> {
  const other = env.engine.get("transactions", id)?.["paired_with"];
  const paired = typeof other === "string" && other !== NOT_OWN;
  await env.engine.upsert("transactions", { id, status: "excluded", duplicate_of: null, ...(paired ? { paired_with: null } : {}) });
  if (!paired) return;
  // The other side of a move is free to find the real payment.
  const leg = env.engine.get("transactions", other);
  if (!leg || leg["deleted"] === 1) return;
  if (leg["source"] === MIRROR_SOURCE) await env.engine.remove("transactions", other);
  else await env.engine.upsert("transactions", { id: other, paired_with: null, ...(leg["label_source"] === "user" ? {} : UNLABELLED) });
  await repairMoves(env);
}

/** "Not a payment": it stays in Activity, crossed out, and counts nowhere. */
export async function markNotPayment(env: NotPaymentEnv, id: string): Promise<void> {
  const t = env.engine.get("transactions", id);
  if (!t || t["deleted"] === 1) throw new Error("That payment was not found");
  if (saidReal(env.engine, id)) await env.engine.remove("settings", REAL + id);
  await exclude(env, id);
}

/** Put it back: it counts again, with the label it had, and the app does not mark it by itself again. */
export async function markIsPayment(env: NotPaymentEnv, id: string): Promise<void> {
  const t = env.engine.get("transactions", id);
  if (!t || t["deleted"] === 1) throw new Error("That payment was not found");
  await env.engine.upsert("settings", { id: REAL + id, key: REAL + id, value: "1" });
  await env.engine.upsert("transactions", { id, status: t["label_source"] === "user" && t["category_id"] !== null ? "confirmed" : "auto" });
}

/** Mark one saved payment when every source of it is a message on this phone that is only an alert. A payment that a
 * statement or another message also reported is real. Returns true when it was marked. */
export async function markIfAlert(env: NotPaymentEnv, id: string): Promise<boolean> {
  const t = env.engine.get("transactions", id);
  if (!t || t["deleted"] === 1 || t["status"] === "excluded" || saidReal(env.engine, id)) return false;
  const sources = env.db.all<{ body: string | null; at: string | null }>(
    `SELECT m.body, m.received_at AS at FROM transaction_sources ts LEFT JOIN sms_source m ON m.source_hash = ts.source_hash AND ts.source = 'sms'
      WHERE ts.deleted = 0 AND ts.transaction_id = ?`,
    [id],
  );
  if (sources.length === 0 || !sources.every((s) => s.body !== null && s.at !== null && isAlert(s.body, s.at))) return false;
  await exclude(env, id);
  return true;
}

/** Once per device: the alerts that an older reader saved as payments. */
export async function markSavedAlerts(env: NotPaymentEnv): Promise<number> {
  if (env.db.all("SELECT 1 FROM device_flags WHERE key = ?", [ALERTS_CHECKED]).length > 0) return 0;
  const ids = env.db.all<{ id: string }>(
    `SELECT DISTINCT t.id FROM transactions t JOIN transaction_sources ts ON ts.transaction_id = t.id AND ts.deleted = 0
       JOIN sms_source m ON m.source_hash = ts.source_hash WHERE t.deleted = 0 AND t.status != 'excluded'`,
  );
  let n = 0;
  for (const { id } of ids) if (await markIfAlert(env, id)) n += 1;
  env.db.run("INSERT OR REPLACE INTO device_flags (key, value) VALUES (?, ?)", [ALERTS_CHECKED, String(n)]);
  return n;
}
