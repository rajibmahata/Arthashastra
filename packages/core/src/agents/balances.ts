/**
 * balances: what is in each of your accounts, from what you told the app and what your bank told it (CR-045).
 *
 * Three kinds of anchor give a balance at one moment:
 *   - a bank message or statement line that states the balance after a payment (balance_after_paise);
 *   - a bank message that only states the balance ("Available balance in A/c XX1234 is Rs 5,000");
 *   - a balance you set yourself on the Accounts screen ("there is ₹X in this account now").
 * The latest anchor wins. Every payment of the account after it is added (credits) or taken away (debits), so the
 * figure moves with your payments even when the bank does not print a balance. An excluded payment never counts.
 *
 * A balance you set is kept in settings (key balance:<account id>), so it syncs encrypted like everything else and
 * needs no new column: a phone on an older version still reads rows from a newer one.
 */
import type { SqlDb } from "../db/types";
import type { SyncEngine } from "../sync/engine";

import { cardOwed, type CardOwed } from "./card-bills";
import { bankContact } from "../banks";
import { institutionName } from "./sms-headers";

export interface BalanceEnv {
  db: SqlDb;
  engine: SyncEngine;
}

/** Where a balance comes from: a bank message or statement, a balance you set, or nothing yet. */
export type BalanceBasis = "bank" | "set";

export interface AccountBalance {
  balancePaise: number | null;
  /** When the anchor was given (ISO). Payments after it are already added in. */
  anchorAt: string | null;
  basis: BalanceBasis | null;
  /** Payments after the anchor that moved the figure. */
  since: number;
}

const KEY = (accountId: string): string => `balance:${accountId}`;
const SEEN = (accountId: string): string => `balance_seen:${accountId}`;
/** Rs 1,000 crore: anything larger is a typing slip. */
const MAX_PAISE = 10 ** 12;

interface SetBalance {
  paise: number;
  at: string;
}

function setting(db: SqlDb, key: string): { id: string; value: string } | undefined {
  return db.all<{ id: string; value: string }>("SELECT id, value FROM settings WHERE deleted = 0 AND key = ? ORDER BY hlc DESC LIMIT 1", [key])[0];
}

function savedBalance(db: SqlDb, key: string): SetBalance | null {
  const row = setting(db, key);
  if (!row) return null;
  try {
    const v = JSON.parse(row.value) as Partial<SetBalance>;
    return Number.isSafeInteger(v.paise) && typeof v.at === "string" ? { paise: v.paise!, at: v.at } : null;
  } catch {
    return null;
  }
}

/** "There is this much in the account now." Whole paise only; an overdrawn account may be below zero. */
export async function setAccountBalance(env: BalanceEnv, accountId: string, paise: number, at: Date): Promise<void> {
  if (!Number.isSafeInteger(paise) || Math.abs(paise) > MAX_PAISE) throw new Error("Enter the balance in rupees, for example 12500.50");
  const account = env.engine.get("accounts", accountId);
  if (!account || account["deleted"] === 1) throw new Error("This account is no longer here");
  // For a card the figure is what you owe on it. It is kept below zero, so it reads the same everywhere.
  const card = account["kind"] === "card";
  if (card && paise < 0) throw new Error("Enter what you owe on the card, 0 or more");
  const row = setting(env.db, KEY(accountId));
  await env.engine.upsert("settings", { ...(row ? { id: row.id } : {}), key: KEY(accountId), value: JSON.stringify({ paise: card ? 0 - paise : paise, at: at.toISOString() }) });
}

/** A message told the balance of the account at a moment. An older message never replaces a newer one. */
export async function noteBalance(env: BalanceEnv, accountId: string, paise: number, at: string): Promise<void> {
  if (!Number.isSafeInteger(paise) || Math.abs(paise) > MAX_PAISE) return;
  const have = savedBalance(env.db, SEEN(accountId));
  if (have && time(have.at) >= time(at)) return;
  const row = setting(env.db, SEEN(accountId));
  await env.engine.upsert("settings", { ...(row ? { id: row.id } : {}), key: SEEN(accountId), value: JSON.stringify({ paise, at }) });
}

/** How long a check you asked for waits for the reply of the bank. */
export const ASK_MINUTES = 30;
const ASKED = (accountId: string): string => `balance_ask:${accountId}`;

/** You are about to call or text the bank for this balance. Kept on this phone only: the reply comes here. */
export function askBalance(db: SqlDb, accountId: string, at: Date): void {
  db.run("INSERT OR REPLACE INTO device_flags (key, value) VALUES (?, ?)", [ASKED(accountId), at.toISOString()]);
}

/** When the balance of this account was last asked for on this phone. */
export function balanceAskedAt(db: SqlDb, accountId: string): string | null {
  return db.all<{ value: string }>("SELECT value FROM device_flags WHERE key = ?", [ASKED(accountId)])[0]?.value ?? null;
}

/** "waiting": asked and no reply read yet. "answered": the bank gave a balance after it. Null once the check is old, or
 * when you typed the balance yourself. */
export function balanceCheck(db: SqlDb, accountId: string, now: number): "waiting" | "answered" | null {
  const asked = balanceAskedAt(db, accountId);
  if (asked === null || now - time(asked) > ASK_MINUTES * 60_000 || now < time(asked)) return null;
  const b = accountBalance(db, accountId);
  if (b.anchorAt === null || time(b.anchorAt) < time(asked)) return "waiting";
  return b.basis === "bank" ? "answered" : null;
}

/** The account a reply without an account number is about: just asked for, not answered yet, and the only one of that
 * bank in the app. */
export function askedAccount(db: SqlDb, header: string, at: string): string | null {
  const bank = bankContact(institutionName(header) ?? "");
  if (bank === null) return null;
  const mine = db
    .all<{ id: string; institution: string }>("SELECT id, institution FROM accounts WHERE deleted = 0 AND is_own = 1 AND kind = 'bank'")
    .filter((a) => bankContact(a.institution) === bank);
  return mine.length === 1 && balanceCheck(db, mine[0]!.id, time(at)) === "waiting" ? mine[0]!.id : null;
}

/** What is owed on a credit card: from the figure you set, or worked out from the payments the app knows (CR-079). The
 * available limit in the messages of a card is not a balance and is never used. */
export function owedOnCard(db: SqlDb, cardId: string): CardOwed {
  const mine = savedBalance(db, KEY(cardId));
  return cardOwed(db, cardId, mine ? { paise: Math.abs(mine.paise), at: mine.at } : null);
}

/** Forget the balance you set: the figure goes back to what the bank messages say. */
export async function clearAccountBalance(env: BalanceEnv, accountId: string): Promise<void> {
  const row = setting(env.db, KEY(accountId));
  if (row) await env.engine.remove("settings", row.id);
}

const time = (iso: string): number => {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? 0 : t;
};

/** The balance of one account now: the latest anchor plus every payment after it. */
export function accountBalance(db: SqlDb, accountId: string): AccountBalance {
  const bank = db.all<{ id: string; b: number; at: string }>(
    `SELECT id, balance_after_paise AS b, occurred_at AS at FROM transactions
      WHERE deleted = 0 AND account_id = ? AND balance_after_paise IS NOT NULL AND status != 'excluded'
      ORDER BY datetime(occurred_at) DESC, id DESC LIMIT 1`,
    [accountId],
  )[0];
  const told = savedBalance(db, SEEN(accountId));
  const mine = savedBalance(db, KEY(accountId));
  let anchor: { paise: number; at: string; basis: BalanceBasis; skip: string | null } | null = null;
  if (bank) anchor = { paise: bank.b, at: bank.at, basis: "bank", skip: bank.id };
  if (told && (!anchor || time(told.at) > time(anchor.at))) anchor = { paise: told.paise, at: told.at, basis: "bank", skip: null };
  if (mine && (!anchor || time(mine.at) >= time(anchor.at))) anchor = { paise: mine.paise, at: mine.at, basis: "set", skip: null };
  if (!anchor) return { balancePaise: null, anchorAt: null, basis: null, since: 0 };
  const after = db.all<{ id: string; direction: string; amount_paise: number; occurred_at: string }>(
    "SELECT id, direction, amount_paise, occurred_at FROM transactions WHERE deleted = 0 AND account_id = ? AND status != 'excluded'",
    [accountId],
  );
  const from = time(anchor.at);
  let balance = anchor.paise;
  let since = 0;
  for (const t of after) {
    if (t.id === anchor.skip || time(t.occurred_at) <= from) continue;
    balance += t.direction === "credit" ? t.amount_paise : -t.amount_paise;
    since += 1;
  }
  return { balancePaise: balance, anchorAt: anchor.at, basis: anchor.basis, since };
}

/** Rupees as typed ("12,500.50", "-300") to paise, without floats. Null when it is not an amount. */
export function rupeesToPaise(text: string): number | null {
  const m = /^\s*(-)?\s*(?:₹|rs\.?|inr)?\s*(\d[\d,]*)(?:\.(\d{1,2}))?\s*$/i.exec(text);
  if (!m) return null;
  const whole = m[2]!.replace(/,/g, "");
  if (whole.length > 12) return null;
  const paise = Number(whole) * 100 + Number((m[3] ?? "").padEnd(2, "0"));
  return m[1] ? -paise : paise;
}
