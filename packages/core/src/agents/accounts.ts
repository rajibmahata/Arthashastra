/**
 * accounts: keep, change or delete an account, including the ones the app found from bank messages.
 *
 * The app only suggests an account (bank name and last 4 digits). The owner decides: Keep, change the details,
 * or Delete. Delete never removes a transaction: its transactions simply have no account until the owner picks one.
 * A deleted account is remembered (bank, last 4, kind) so the next message does not add it again, and the
 * UPI IDs under it go with it. A pairing of own moves that used it is released, so both legs are looked at again.
 */
import { labelCardBills } from "./card-bills";
import type { SqlDb } from "../db/types";
import type { SyncEngine } from "../sync/engine";
import { MIRROR_SOURCE } from "./own-moves";

export interface AccountEnv {
  db: SqlDb;
  engine: SyncEngine;
}

export const ACCOUNT_KINDS = ["bank", "card", "wallet"] as const;
export type AccountKind = (typeof ACCOUNT_KINDS)[number];

export interface AccountChanges {
  displayName?: string | null;
  institution?: string;
  last4?: string;
  kind?: AccountKind;
}

/** "This is my account": the suggestion is accepted. */
export async function keepAccount(env: AccountEnv, id: string): Promise<void> {
  await env.engine.upsert("accounts", { id, needs_review: 0 });
}

/** Change an account. Every field is checked; changing anything counts as keeping it. */
export async function updateAccount(env: AccountEnv, id: string, changes: AccountChanges): Promise<void> {
  const patch: Record<string, string | number | null> = { id, needs_review: 0 };
  if (changes.institution !== undefined) {
    const name = changes.institution.trim();
    if (name.length < 2) throw new Error("Enter the bank or wallet name");
    patch["institution"] = name;
  }
  if (changes.last4 !== undefined) {
    // ICICI prints only 3 digits (XX234), so an account found from its messages has 3.
    if (!/^\d{3,4}$/.test(changes.last4)) throw new Error("Enter only the last 4 digits");
    patch["last4"] = changes.last4;
  }
  if (changes.kind !== undefined) {
    if (!(ACCOUNT_KINDS as readonly string[]).includes(changes.kind)) throw new Error("Choose bank account, credit card or wallet");
    patch["kind"] = changes.kind;
  }
  if (changes.displayName !== undefined) patch["display_name"] = changes.displayName === null ? null : changes.displayName.trim() || null;
  await env.engine.upsert("accounts", patch);
}

const UPI = /^[a-z0-9._-]{2,}@[a-z0-9]{2,}$/;

/** Add a UPI ID to an account, or change one (give its id). */
export async function saveUpiId(env: AccountEnv, accountId: string, typed: string, id?: string): Promise<void> {
  const value = typed.trim().toLowerCase();
  if (!UPI.test(value)) throw new Error("A UPI ID looks like name@bank");
  const same = env.db.all<{ id: string }>("SELECT id FROM payment_ids WHERE deleted = 0 AND kind = 'upi' AND value = ?", [value]);
  if (same.some((r) => r.id !== id)) throw new Error("This UPI ID is already added");
  await env.engine.upsert("payment_ids", { ...(id ? { id } : {}), account_id: accountId, kind: "upi", value });
}

export async function removeUpiId(env: AccountEnv, id: string): Promise<void> {
  await env.engine.remove("payment_ids", id);
}

/** Delete an account. Its transactions stay, without an account. */
export async function deleteAccount(env: AccountEnv, id: string): Promise<void> {
  const account = env.engine.get("accounts", id);
  if (!account) return;
  if (typeof account["institution"] === "string" && typeof account["last4"] === "string") {
    await env.engine.upsert("ignored_accounts", { institution: account["institution"], last4: account["last4"], kind: String(account["kind"]) });
  }
  for (const p of env.db.all<{ id: string }>("SELECT id FROM payment_ids WHERE deleted = 0 AND account_id = ?", [id])) {
    await env.engine.remove("payment_ids", p.id);
  }
  const moved = env.db.all<{ id: string; paired_with: string | null }>(
    "SELECT id, paired_with FROM transactions WHERE deleted = 0 AND account_id = ? AND paired_with IS NOT NULL AND paired_with != '-'",
    [id],
  );
  for (const t of moved) {
    for (const leg of [t.id, t.paired_with!]) {
      const row = env.engine.get("transactions", leg);
      if (row?.["source"] === MIRROR_SOURCE) {
        await env.engine.remove("transactions", leg); // it stood only for the other side
        continue;
      }
      if (row && row["label_source"] === "user") {
        await env.engine.upsert("transactions", { id: leg, paired_with: null }); // your own label stays
        continue;
      }
      await env.engine.upsert("transactions", {
        id: leg,
        paired_with: null,
        flow_type: null,
        category_id: null,
        subcategory_id: null,
        rule_id: null,
        confidence: null,
        label_source: null,
        status: "auto",
      });
    }
  }
  for (const t of env.db.all<{ id: string }>("SELECT id FROM transactions WHERE deleted = 0 AND account_id = ?", [id])) {
    await env.engine.upsert("transactions", { id: t.id, account_id: null });
  }
  await env.engine.remove("accounts", id);
  await labelCardBills(env); // bills of a card that is gone are spending again
}
