/**
 * bill-questions: what the app asks once, so that a bill is followed before three payments show a pattern (CR-099).
 *
 * - After the first or second payment of a bill, an EMI, a premium, rent, fees or a subscription: does it come again?
 * - A loan of the tracker without a day: on which day is the EMI due?
 * An answer is never asked for again. "No" is kept in the settings row `repeat:<payee id>`.
 */
import type { SqlDb, SqlValue } from "../db/types";
import type { SyncEngine } from "../sync/engine";
import { isNamelessAutopay } from "./autopay-key";
import { addDays, addMonths, dayDiff } from "./days";
import { istDay } from "./ledger";
import { kindOfLabel } from "./purposes";
import { recurringEdit, recurringName, saveRecurringEdit } from "./recurring";
import { intervalOf, nearAmount, nextDue, SAME_AMOUNT_PCT, type IntervalName } from "./streams";

interface Env {
  db: SqlDb;
  engine: SyncEngine;
}

export type BillQuestion =
  | { ask: "repeat"; id: string; payeeId: string; name: string; amountPaise: number; paidOn: string }
  | { ask: "day"; id: string; seriesId: string; name: string; amountPaise: number };

const ASKED = "repeat:";
/** Only a payment of the last weeks: an older one is better asked about when it comes again. */
const RECENT_DAYS = 45;
const MOST_PAYMENTS = 2;
const ASK_ABOUT = ["spending.bills_and_utilities", "spending.rent_and_housing", "spending.insurance", "spending.education", "spending.subscriptions", "transfer_person.rent_to_landlord"].map((k) => `cat:${k}`);

export function billQuestions(db: SqlDb, now: number): BillQuestion[] {
  const today = istDay(new Date(now).toISOString());
  const out: BillQuestion[] = db
    .all<Record<string, SqlValue>>("SELECT id, counterparty_id, amount_typical_paise AS amount FROM recurring_series WHERE deleted = 0 AND active = 1 AND id LIKE 'loan-emi:%' AND next_due_on IS NULL ORDER BY id")
    .map((s) => ({ ask: "day", id: `day:${String(s["id"])}`, seriesId: String(s["id"]), name: recurringName(db, String(s["id"]), s["counterparty_id"]), amountPaise: Number(s["amount"] ?? 0) }));
  const emis = db.all<{ n: number }>("SELECT amount_typical_paise AS n FROM recurring_series WHERE deleted = 0 AND kind = 'emi' AND amount_typical_paise IS NOT NULL").map((r) => r.n);
  const rows = db.all<{ payee: string; name: string; normalized: string; at: string; paise: number; flow: string | null }>(
    `SELECT t.counterparty_id AS payee, COALESCE(NULLIF(c.alias, ''), c.name) AS name, c.normalized AS normalized, t.occurred_at AS at, t.amount_paise AS paise, t.flow_type AS flow
       FROM transactions t JOIN counterparties c ON c.id = t.counterparty_id
      WHERE t.deleted = 0 AND t.status != 'excluded' AND t.direction = 'debit' AND t.recurring_id IS NULL AND datetime(t.occurred_at) >= datetime(?)
        AND (t.flow_type = 'emi' OR t.category_id IN (${ASK_ABOUT.map(() => "?").join(", ")}))
        AND NOT EXISTS (SELECT 1 FROM recurring_series s WHERE s.deleted = 0 AND s.counterparty_id = t.counterparty_id)
        AND NOT EXISTS (SELECT 1 FROM settings k WHERE k.deleted = 0 AND k.key = '${ASKED}' || t.counterparty_id)
        AND (SELECT count(*) FROM transactions o WHERE o.deleted = 0 AND o.status != 'excluded' AND o.direction = 'debit' AND o.counterparty_id = t.counterparty_id) <= ${MOST_PAYMENTS}
      ORDER BY datetime(t.occurred_at) DESC, t.id`,
    [new Date(now - RECENT_DAYS * 86_400_000).toISOString(), ...ASK_ABOUT],
  );
  const seen = new Set<string>();
  const ask: Extract<BillQuestion, { ask: "repeat" }>[] = [];
  for (const r of rows) {
    if (seen.has(r.payee) || isNamelessAutopay(r.normalized) || istDay(r.at) > today) continue;
    seen.add(r.payee);
    if (r.flow === "emi" && emis.some((n) => nearAmount(n, r.paise, 2))) continue; // the loan is followed already
    ask.push({ ask: "repeat", id: ASKED + r.payee, payeeId: r.payee, name: r.name, amountPaise: r.paise, paidOn: istDay(r.at) });
  }
  return [...out, ...ask.sort((a, b) => b.amountPaise - a.amountPaise || (a.id < b.id ? -1 : 1))];
}

/** How often it comes, or null for "only once". The entry it makes is yours and follows the payments from then on. */
export async function answerRepeat(env: Env, payeeId: string, every: IntervalName | null, now: number): Promise<string | null> {
  const key = ASKED + payeeId;
  if (every === null) {
    await env.engine.upsert("settings", { id: key, key, value: "no" });
    return null;
  }
  const last = env.db.all<{ id: string; at: string; paise: number; flow: string | null; category: string | null }>(
    "SELECT id, occurred_at AS at, amount_paise AS paise, flow_type AS flow, category_id AS category FROM transactions WHERE deleted = 0 AND status != 'excluded' AND direction = 'debit' AND counterparty_id = ? ORDER BY datetime(occurred_at) DESC, id DESC LIMIT 1",
    [payeeId],
  )[0];
  if (!last) throw new Error("That payment was not found");
  const paid = istDay(last.at);
  const day = Number(paid.slice(8, 10));
  const iv = intervalOf(every);
  let due = nextDue(iv, paid, iv.months === 0 ? null : day);
  while (dayDiff(istDay(new Date(now).toISOString()), due) > iv.length / 3) due = nextDue(iv, due, iv.months === 0 ? null : day);
  const kind = kindOfLabel(last.flow ?? "", last.category ?? "") ?? "bill";
  const id = await env.engine.upsert("recurring_series", {
    counterparty_id: payeeId,
    kind,
    interval: every,
    amount_typical_paise: last.paise,
    tolerance_pct: SAME_AMOUNT_PCT,
    day_of_period: day,
    next_due_on: due,
    last_seen_on: paid,
    active: 1,
  });
  await saveRecurringEdit(env, id, { manual: true, kind, interval: every });
  await env.engine.upsert("transactions", { id: last.id, recurring_id: id });
  await env.engine.upsert("settings", { id: key, key, value: every });
  return id;
}

/** The day of the month a loan is due: the next such day is its due date. */
export async function answerDueDay(env: Env, seriesId: string, day: number, now: number): Promise<void> {
  const s = env.engine.get("recurring_series", seriesId);
  if (!s || s["deleted"] === 1) throw new Error("This entry is no longer here");
  if (!Number.isInteger(day) || day < 1 || day > 31) throw new Error("Enter a day from 1 to 31");
  const today = istDay(new Date(now).toISOString());
  const on = (month: string): string => {
    const end = Number(addDays(addMonths(`${month}-01`, 1), -1).slice(8, 10));
    return `${month}-${String(Math.min(day, end)).padStart(2, "0")}`;
  };
  const here = on(today.slice(0, 7));
  const dueOn = here >= today ? here : on(addMonths(`${today.slice(0, 7)}-01`, 1).slice(0, 7));
  await saveRecurringEdit(env, seriesId, { ...recurringEdit(env.db, seriesId), day, dueOn, dueAfter: typeof s["last_seen_on"] === "string" ? s["last_seen_on"] : "" });
  await env.engine.upsert("recurring_series", { id: seriesId, day_of_period: day, next_due_on: dueOn });
}
