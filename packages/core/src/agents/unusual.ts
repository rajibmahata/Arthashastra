/**
 * unusual: payments that look different from your own pattern, with the reason in plain words.
 *
 * Rules over your own history, no model file and nothing sent anywhere (docs/decisions/010). Five signals:
 *   spike      much more than you usually pay this payee (needs at least 3 earlier payments)
 *   new_payee  a first payment to someone new that is large for you
 *   duplicate  the same amount to the same payee twice within 30 minutes
 *   burst      three or more tiny debits within 15 minutes (how a stolen card is often tested)
 *   night      a large payment between midnight and 5 in the morning (adds to another signal, never alone)
 * A payment shows only when the signals add up to a score of 2 or more. The words say "unusual", never "fraud":
 * a statistic cannot know. "This is fine" is remembered and synced. Own moves, refunds and credits are never looked at.
 */
import type { SqlDb } from "../db/types";
import type { SyncEngine } from "../sync/engine";
import { dayDiff, median } from "./days";
import { istDay } from "./ledger";

export type UnusualKind = "spike" | "new_payee" | "duplicate" | "burst" | "night";

export interface UnusualReason {
  kind: UnusualKind;
  text: string;
}

export interface UnusualItem {
  id: string;
  occurredAt: string;
  amountPaise: number;
  payee: string | null;
  score: number;
  reasons: UnusualReason[];
}

export interface UnusualEnv {
  db: SqlDb;
  engine: SyncEngine;
}

const FINE = "unusual.fine";
const LOOKBACK_DAYS = 180;
const SHOW_DAYS = 7;
const MIN_PRIOR = 3;
export const SPIKE_FLOOR_PAISE = 50_000; // under Rs 500 is never a spike, however many times the usual
export const NEW_PAYEE_FLOOR_PAISE = 500_000;
export const NIGHT_FLOOR_PAISE = 300_000;
const DUPLICATE_MS = 30 * 60_000;
const BURST_MS = 15 * 60_000;
const TINY_PAISE = 10_000;
const SHOW_SCORE = 2;
const MAX_SHOWN = 5;

interface Debit {
  id: string;
  at: number;
  iso: string;
  amount: number;
  cp: string | null;
  payee: string | null;
  mode: string;
}

const rupees = (paise: number): string => `Rs ${Math.round(paise / 100).toLocaleString("en-IN")}`;

function fine(db: SqlDb): Set<string> {
  const row = db.all<{ value: string }>("SELECT value FROM settings WHERE deleted = 0 AND key = ?", [FINE])[0];
  try {
    return new Set(row ? (JSON.parse(row.value) as string[]) : []);
  } catch {
    return new Set();
  }
}

/** "This is fine": it is not shown again, on any of your devices. */
export async function markFine(env: UnusualEnv, id: string): Promise<void> {
  const row = env.db.all<{ id: string }>("SELECT id FROM settings WHERE deleted = 0 AND key = ?", [FINE])[0];
  const next = fine(env.db).add(id);
  await env.engine.upsert("settings", { ...(row ? { id: row.id } : {}), key: FINE, value: JSON.stringify([...next].sort()) });
}

const hourIst = (at: number): number => new Date(at + 5.5 * 3_600_000).getUTCHours();

/** The payments of the last week that look unusual for you, strongest first. */
export function findUnusual(db: SqlDb, now: number): UnusualItem[] {
  const today = istDay(new Date(now).toISOString());
  const rows = db.all<{ id: string; occurred_at: string; amount_paise: number; counterparty_id: string | null; name: string | null; mode: string | null }>(
    `SELECT t.id, t.occurred_at, t.amount_paise, t.counterparty_id, c.name, t.mode
       FROM transactions t LEFT JOIN counterparties c ON c.id = t.counterparty_id
      WHERE t.deleted = 0 AND t.direction = 'debit' AND COALESCE(t.flow_type, '') != 'own_move'
        AND t.status != 'excluded' AND datetime(t.occurred_at) >= datetime(?)
      ORDER BY datetime(t.occurred_at), t.id`,
    [new Date(now - LOOKBACK_DAYS * 86_400_000).toISOString()],
  );
  const debits: Debit[] = rows.map((r) => ({
    id: r.id,
    at: Date.parse(r.occurred_at),
    iso: r.occurred_at,
    amount: r.amount_paise,
    cp: r.counterparty_id,
    payee: r.name,
    mode: r.mode ?? "other",
  }));
  const hidden = fine(db);
  const out: UnusualItem[] = [];
  debits.forEach((t, index) => {
    const age = dayDiff(today, istDay(t.iso));
    if (age < 0 || age >= SHOW_DAYS || hidden.has(t.id)) return;
    const before = debits.slice(0, index);
    const reasons: UnusualReason[] = [];
    let score = 0;

    const prior = t.cp === null ? [] : before.filter((o) => o.cp === t.cp).map((o) => o.amount);
    if (prior.length >= MIN_PRIOR && t.amount >= SPIKE_FLOOR_PAISE) {
      const usual = median(prior);
      const spread = median(prior.map((a) => Math.abs(a - usual))) * 1.4826;
      const limit = Math.max(3 * usual, usual + 8 * Math.max(spread, 0.05 * usual));
      if (t.amount > limit) {
        reasons.push({ kind: "spike", text: `You usually pay this payee about ${rupees(usual)}. This one was ${rupees(t.amount)}` });
        score += 2 + Math.min(1, (t.amount / Math.max(usual, 1) - 3) / 10);
      }
    }
    if (t.cp !== null && prior.length === 0 && t.amount >= NEW_PAYEE_FLOOR_PAISE) {
      const all = before.map((o) => o.amount);
      if (all.length < 10 || t.amount >= 5 * median(all)) {
        reasons.push({ kind: "new_payee", text: `A first payment to this payee, and a large one for you (${rupees(t.amount)})` });
        score += 2;
      }
    }
    const twin = before.find((o) => o.cp === t.cp && t.cp !== null && o.amount === t.amount && t.at - o.at >= 0 && t.at - o.at <= DUPLICATE_MS);
    if (twin && t.mode !== "nach") {
      const minutes = Math.max(1, Math.round((t.at - twin.at) / 60_000));
      reasons.push({ kind: "duplicate", text: `The same amount to the same payee ${minutes} minute${minutes === 1 ? "" : "s"} earlier` });
      score += 2.5;
    }
    if (t.amount < TINY_PAISE) {
      const run = [...before.filter((o) => t.at - o.at <= BURST_MS && o.amount < TINY_PAISE), t];
      if (run.length >= 3) {
        reasons.push({ kind: "burst", text: `${run.length} tiny payments within 15 minutes` });
        score += 2;
      }
    }
    if (hourIst(t.at) < 5 && t.amount >= NIGHT_FLOOR_PAISE && score > 0) {
      reasons.push({ kind: "night", text: `Paid at night (${rupees(t.amount)})` });
      score += 1;
    }
    if (score >= SHOW_SCORE) out.push({ id: t.id, occurredAt: t.iso, amountPaise: t.amount, payee: t.payee, score, reasons });
  });
  return out.sort((a, b) => b.score - a.score || b.occurredAt.localeCompare(a.occurredAt)).slice(0, MAX_SHOWN);
}
