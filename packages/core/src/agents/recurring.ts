/**
 * recurring: what repeats, and when the next one is due (docs/05 agent 6; AC9.x; CR-079).
 *
 * Entries come from three places:
 *   - your payments: chains found by streams.ts for each payee, then for names that start the same and for autopay
 *     without a name. Only commitments count: loans, SIPs, subscriptions, bills, rent and other regular payments to
 *     people, card bills, and steady monthly payments that have no label yet. Food, groceries, shopping, travel and
 *     fuel are habits, not commitments, whatever their rhythm. An entry whose payments no longer fit is switched off;
 *   - your tracker: the EMI of a loan and the due date of a premium, until payments for them are found;
 *   - you: entries you add. What you change on any entry stays (settings row recurring:<id>, synced like the rest).
 *
 * A new price keeps the entry and raises an alert (AC9.2). An entry that has missed two periods is inactive.
 * Nothing is written when nothing changed.
 */
import type { SqlDb, SqlValue } from "../db/types";
import type { SyncEngine } from "../sync/engine";
import { LENDING, READ_AS_RECEIVED } from "../views/flow";
import { accountName, FEE_SOURCE } from "./own-moves";
import { raiseAlert } from "./alerts";
import { isNamelessAutopay } from "./autopay-key";
import { BillTold, billNotices } from "./bill-notices";
import { billedCard } from "./card-bills";
import { dayDiff, median } from "./days";
import { istDay } from "./ledger";
import { kindOfLabel, kindOfPurpose, RECURRING_KINDS, type Purpose, type RecurringKind } from "./purposes";
import { findStreams, intervalOf, INTERVALS, nearAmount, nextDue, SAME_AMOUNT_PCT, usualDay, type Interval, type IntervalName, type Point, type Stream, type StreamRules } from "./streams";

export { MIN_PAYMENTS, SAME_AMOUNT_PCT } from "./streams";
export type { IntervalName } from "./streams";

export interface RecurringEnv {
  db: SqlDb;
  engine: SyncEngine;
}

type Row = Record<string, SqlValue>;

const CARD_BILL = "cat:own_move.credit_card_bill";
const HABITS = ["food_and_dining", "groceries", "transport_and_fuel", "shopping", "travel", "cash"].map((k) => `cat:spending.${k}`);
const HOUSEHOLD = new Set(["cat:transfer_person.family", "cat:transfer_person.rent_to_landlord"]);
const AUTO_MODES = new Set(["nach", "ecs", "si", "bill"]);

export interface Payment extends Point {
  payee: string | null;
  name: string;
  category: string;
  /** What the label says it is, or null when it has no telling label. */
  kind: RecurringKind | null;
  account: string | null;
  recurringId: string | null;
  mode: string;
}

const kindOf = (r: Row): RecurringKind | null => (r["direction"] === "credit" ? "income" : kindOfLabel(String(r["flow_type"] ?? ""), String(r["category_id"] ?? "")));

function payments(db: SqlDb): Payment[] {
  return db
    .all<Row>(
      `SELECT t.id, t.occurred_at, t.amount_paise, t.direction, t.flow_type, t.category_id, t.counterparty_id, t.account_id, t.recurring_id, t.mode, c.normalized AS cname
         FROM transactions t LEFT JOIN counterparties c ON c.id = t.counterparty_id LEFT JOIN accounts a ON a.id = t.account_id
        WHERE t.deleted = 0 AND t.status != 'excluded' AND COALESCE(t.flow_type, '') != 'refund' AND t.source != '${FEE_SOURCE}' AND NOT ${READ_AS_RECEIVED}
          AND (COALESCE(t.flow_type, '') != 'own_move' OR (t.direction = 'debit' AND t.category_id = '${CARD_BILL}' AND COALESCE(a.kind, 'bank') != 'card'))
          AND COALESCE(t.category_id, '') NOT IN ('${LENDING}', ${HABITS.map((h) => `'${h}'`).join(", ")})`,
    )
    .map((r) => ({
      id: String(r["id"]),
      day: istDay(String(r["occurred_at"])),
      amount: Number(r["amount_paise"]),
      payee: typeof r["counterparty_id"] === "string" ? r["counterparty_id"] : null,
      name: String(r["cname"] ?? ""),
      category: String(r["category_id"] ?? ""),
      kind: kindOf(r),
      account: typeof r["account_id"] === "string" ? r["account_id"] : null,
      recurringId: typeof r["recurring_id"] === "string" ? r["recurring_id"] : null,
      mode: String(r["mode"] ?? "other"),
    }));
}

function rulesFor(list: Payment[]): StreamRules {
  const kind = [...list].reverse().find((p) => p.kind !== null)?.kind ?? null;
  return {
    // Bills and card bills differ each month. Other commitments change less. Without a label, and for a person who is not
    // family or a landlord, only a steady amount counts.
    loosePct: kind === "bill" || kind === "card" ? 75 : kind === null || (kind === "person" && !list.some((p) => HOUSEHOLD.has(p.category))) ? 0 : 50,
    weekly: kind !== null && kind !== "bill" && kind !== "card",
    yearlyFromTwo: kind === "bill" || kind === "subscription" || kind === "sip",
  };
}

// ------------------------------------------------------------------ names

const COMMON = new Set("THE BANK HDFC ICICI STATE AXIS KOTAK INDIA INDIAN PAYMENT PAYMENTS PAYTM PHONEPE GOOGLE RAZORPAY BILLDESK PAYU AUTOPAY MANDATE NACH INDUSIND FEDERAL CANARA UNION PUNJAB BAJAJ TATA RELIANCE ADITYA BIRLA HOME LOAN MONTHLY RENT SHRI UTIB".split(" "));

/** The word that tells who it is ("NETFLIX" in "NETFLIX COM"), or null when the first word could be anyone. */
function keyWord(name: string): string | null {
  const first = name.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean)[0] ?? "";
  return first.length >= 5 && !/\d/.test(first) && !COMMON.has(first) ? first : null;
}

const SMALL_WORDS = new Set("LTD LIMITED PVT PRIVATE THE AND FOR OF MY EMI LOAN BANK POLICY PREMIUM INSURANCE PLAN CAR HOME PERSONAL BILL RENT LIFE".split(" "));
const words = (name: string): string[] => name.toUpperCase().split(/[^A-Z0-9]+/).filter((w) => w.length >= 3 && !SMALL_WORDS.has(w) && !/^\d+$/.test(w));
const shareWord = (a: string, b: string): boolean => {
  const other = new Set(words(b));
  return words(a).some((w) => other.has(w));
};
/** A shared word that is not only the name of a bank: one bank has many products. */
const shareOwnWord = (a: string, b: string): boolean => {
  const other = new Set(words(b));
  return words(a).some((w) => !COMMON.has(w) && other.has(w));
};

// ------------------------------------------------------------------ what you changed

/** What you set on an entry. It wins over what is found. */
export interface RecurringEdit {
  name?: string;
  kind?: RecurringKind;
  /** What it is for, when the labels of its payments do not say (purposes.ts). */
  purpose?: Purpose;
  amountPaise?: number;
  interval?: IntervalName;
  /** The day of the month it is due. */
  day?: number;
  /** The due date you typed, and the last payment known then: it holds until a later payment comes. */
  dueOn?: string;
  dueAfter?: string;
  /** You added this entry. */
  manual?: boolean;
  stopped?: boolean;
  /** You said it was paid on this day. */
  paidOn?: string;
  /** Every time you said so, with the amount then, newest last. The months they were paid in count them. */
  paidLog?: { day: string; paise: number }[];
}

const EDIT = "recurring:";
const editRow = (db: SqlDb, id: string): { id: string; value: string } | undefined =>
  db.all<{ id: string; value: string }>("SELECT id, value FROM settings WHERE deleted = 0 AND key = ? ORDER BY hlc DESC LIMIT 1", [EDIT + id])[0];

function parseEdit(value: string): RecurringEdit {
  try {
    const v = JSON.parse(value) as unknown;
    return typeof v === "object" && v !== null ? (v as RecurringEdit) : {};
  } catch {
    return {};
  }
}

export function recurringEdit(db: SqlDb, id: string): RecurringEdit {
  const row = editRow(db, id);
  return row ? parseEdit(row.value) : {};
}

export function allRecurringEdits(db: SqlDb): Map<string, RecurringEdit> {
  return new Map(db.all<{ key: string; value: string }>("SELECT key, value FROM settings WHERE deleted = 0 AND key LIKE 'recurring:%' ORDER BY hlc").map((r) => [r.key.slice(EDIT.length), parseEdit(r.value)]));
}

export async function saveRecurringEdit(env: RecurringEnv, id: string, edit: RecurringEdit): Promise<void> {
  const row = editRow(env.db, id);
  await env.engine.upsert("settings", { ...(row ? { id: row.id } : {}), key: EDIT + id, value: JSON.stringify(edit) });
}

const LOAN = "loan-emi:";
const PREMIUM = "premium:";
const CARD = "card-bill:";
/** An entry known only from a message of the bank that a bill is due (CR-099). */
const TOLD = "bill-notice:";

export type RecurringSource = "payments" | "tracker" | "you" | "bank";
/** Where an entry comes from. */
export const recurringSource = (id: string, edit: RecurringEdit | undefined): RecurringSource =>
  edit?.manual ? "you" : id.startsWith(LOAN) || id.startsWith(PREMIUM) ? "tracker" : id.startsWith(TOLD) ? "bank" : "payments";

/** What an entry is called: your name for it, the payee, or what it stands for. */
export function recurringName(db: SqlDb, id: string, counterpartyId: SqlValue | undefined): string {
  const yours = recurringEdit(db, id).name;
  if (yours) return yours;
  if (id.startsWith(CARD)) return `${accountName(db, id.slice(CARD.length)) ?? "Credit card"} bill`;
  if (id.startsWith(TOLD)) return billNotices(db).find((n) => n.key === id.slice(TOLD.length))?.name ?? "Bill";
  if (id.startsWith(LOAN)) return db.all<{ lender: string }>("SELECT lender FROM loans WHERE id = ?", [id.slice(LOAN.length)])[0]?.lender ?? "Loan EMI";
  if (id.startsWith(PREMIUM)) return db.all<{ name: string }>("SELECT name FROM other_assets WHERE id = ?", [id.slice(PREMIUM.length)])[0]?.name ?? "Premium";
  if (typeof counterpartyId !== "string") return "Autopay with no name";
  const c = db.all<{ name: string; alias: string | null }>("SELECT name, alias FROM counterparties WHERE id = ?", [counterpartyId])[0];
  return c?.alias || c?.name || "Recurring payment";
}

// ------------------------------------------------------------------ detection

export interface RecurringReport {
  /** Entries found from payments. */
  series: number;
  created: number;
  priceChanges: number;
}

const FIELDS = ["counterparty_id", "kind", "interval", "amount_typical_paise", "tolerance_pct", "day_of_period", "next_due_on", "last_seen_on", "active"] as const;

async function put(env: RecurringEnv, id: string, next: Row): Promise<boolean> {
  const have = env.engine.get("recurring_series", id);
  if (have && have["deleted"] === 0 && FIELDS.every((f) => next[f] === undefined || next[f] === have[f])) return false;
  await env.engine.upsert("recurring_series", { id, ...next });
  return !have;
}

async function linkPayments(env: RecurringEnv, id: string, list: readonly Payment[]): Promise<void> {
  for (const p of list) if (p.recurringId !== id) await env.engine.upsert("transactions", { id: p.id, recurring_id: id });
}

function allStreams(all: Payment[], db: SqlDb): { stream: Stream<Payment>; card: string | null }[] {
  const out: { stream: Stream<Payment>; card: string | null }[] = [];
  const used = new Set<string>();
  const take = (list: Payment[], rules: StreamRules, card: string | null = null): void => {
    for (const stream of findStreams(list, rules)) {
      out.push({ stream, card });
      for (const p of stream.points) used.add(p.id);
    }
  };
  const group = (list: Payment[], key: (p: Payment) => string | null): Map<string, Payment[]> => {
    const m = new Map<string, Payment[]>();
    for (const p of list) {
      const k = key(p);
      if (k === null) continue;
      const g = m.get(k);
      if (g) g.push(p);
      else m.set(k, [p]);
    }
    return m;
  };
  const byDay = [...all].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.id < b.id ? -1 : 1));
  const side = (p: Payment): string => (p.kind === "income" ? "in" : "out");
  const cardFor = new Map<string, string | null>();
  const cardOf = (p: Payment): string | null => {
    if (!cardFor.has(p.name)) cardFor.set(p.name, billedCard(db, p.name));
    return cardFor.get(p.name)!;
  };
  for (const [key, list] of group(byDay.filter((p) => p.kind === "card"), (p) => cardOf(p) ?? `?${p.payee ?? ""}`)) take(list, rulesFor(list), key.startsWith("?") ? null : key);
  const rest = byDay.filter((p) => p.kind !== "card");
  // Every automatic debit without a name has the same payee: a loan and a SIP are told apart by account and steady amount.
  const nameless = (p: Payment): boolean => isNamelessAutopay(p.name);
  for (const list of group(rest, (p) => (p.payee ? `${p.payee}|${side(p)}${nameless(p) ? `|${p.account ?? ""}` : ""}` : null)).values()) {
    if (list.length >= 2) take(list, nameless(list[0]!) ? { ...rulesFor(list), loosePct: 0 } : rulesFor(list));
  }
  // The bank wrote the name in different ways: the same first word, and one steady amount.
  const left = rest.filter((p) => !used.has(p.id));
  for (const list of group(left, (p) => (p.kind === "person" ? null : keyWord(p.name) && `${keyWord(p.name)}|${side(p)}`)).values()) {
    if (new Set(list.map((p) => p.payee)).size > 1) take(list, { ...rulesFor(list), loosePct: 0 });
  }
  // Autopay without a name: the same amount from the same account.
  for (const list of group(left, (p) => (p.payee === null && p.kind !== "income" && AUTO_MODES.has(p.mode) ? `${p.account ?? ""}` : null)).values()) take(list, { loosePct: 0, weekly: false, yearlyFromTwo: false });
  return out;
}

/** Find and update the entries from the payments, the tracker and what you added. Safe to run every day. */
export async function detectRecurring(env: RecurringEnv, now: number): Promise<RecurringReport> {
  const today = istDay(new Date(now).toISOString());
  const report: RecurringReport = { series: 0, created: 0, priceChanges: 0 };
  const all = payments(env.db);
  const edits = allRecurringEdits(env.db);
  const existing = env.db.all<Row>("SELECT * FROM recurring_series WHERE deleted = 0 ORDER BY id");
  const taken = new Set<string>();
  const inStream = new Set<string>();
  const found: Found[] = [];
  const told = new BillTold(env.db, all, edits, today);

  for (const { stream, card } of allStreams(all, env.db)) {
    const list = stream.points;
    const last = list[list.length - 1]!;
    const kind = [...list].reverse().find((p) => p.kind !== null)?.kind ?? "bill";
    const id = (card !== null && !taken.has(CARD + card) ? CARD + card : null) ?? matchSeries(existing, edits, taken, stream, kind, env.db) ?? newId(env, taken, list[0]!.id);
    taken.add(id);
    const edit = edits.get(id) ?? {};
    const amounts = list.slice(-3).map((p) => p.amount);
    const [before, prev] = [list[list.length - 3], list[list.length - 2]!];
    const steady = before !== undefined && nearAmount(prev.amount, before.amount);
    const changed = steady && kind !== "card" && !nearAmount(last.amount, prev.amount);
    const iv = edit.interval ? intervalOf(edit.interval) : stream.interval;
    const days = list.map((p) => p.day);
    const lastDay = edit.paidOn && edit.paidOn > last.day ? edit.paidOn : last.day;
    const day = edit.day ?? usualDay(days);
    const due = dueWith(edit, iv, lastDay, day, dueAfterPaid(iv, nextDue(iv, lastDay === last.day ? prev.day : last.day, day), lastDay, day));
    // What the bank says about this bill is surer than the pattern.
    const bill = told.take({ id, kind: edit.kind ?? kind, name: list.map((p) => p.name).join(" "), amount: last.amount, card, edit, due, iv, day });
    const isNew = await put(env, id, {
      counterparty_id: last.payee,
      kind: edit.kind ?? kind,
      interval: iv.name,
      amount_typical_paise: bill?.amount ?? edit.amountPaise ?? Math.round(changed ? last.amount : median(amounts)),
      tolerance_pct: SAME_AMOUNT_PCT,
      day_of_period: day,
      next_due_on: bill?.due ?? due,
      last_seen_on: bill?.paidOn && bill.paidOn > lastDay ? bill.paidOn : lastDay,
      active: edit.stopped || (!bill?.open && dayDiff(today, lastDay) > 2 * iv.length) ? 0 : 1,
    });
    if (isNew) report.created += 1;
    report.series += 1;
    found.push({ id, kind: edit.kind ?? kind, amount: last.amount, name: list.map((p) => p.name).join(" "), insurance: list.some((p) => p.category === "cat:spending.insurance") });
    await linkPayments(env, id, list);
    for (const p of list) inStream.add(p.id);
    if (changed) {
      const raised = await raiseAlert(env, {
        key: `price_change:${id}:${last.id}`,
        kind: "price_change",
        refTable: "recurring_series",
        refId: id,
        dueAt: new Date(now).toISOString(),
        payload: { series_id: id, old_paise: prev.amount, new_paise: last.amount },
      });
      if (raised) report.priceChanges += 1;
    }
  }

  const known = await fromTracker(env, today, found, edits);
  const byHand = new Set<string>();
  const loose = all.filter((p) => !inStream.has(p.id));
  for (const s of env.db.all<Row>("SELECT * FROM recurring_series WHERE deleted = 0 ORDER BY id")) {
    const id = String(s["id"]);
    if (taken.has(id) || id.startsWith(TOLD) || told.isCardEntry(id)) continue;
    const edit = edits.get(id);
    if (edit !== undefined || known.has(id)) byHand.add(id);
    if (byHand.has(id)) await followByHand(env, s, edit ?? {}, loose, today, known, all.some((p) => p.recurringId === id), told);
    else if (s["active"] === 1) await put(env, id, { active: 0 }); // its payments no longer make a commitment
  }
  await fromBank(env, told, edits, byHand);
  const fits = new Set(all.map((p) => p.id));
  // A payment that left its entry (it was relabelled, or it was a one-off) no longer points at it.
  for (const p of env.db.all<{ id: string; recurring_id: string }>("SELECT id, recurring_id FROM transactions WHERE deleted = 0 AND recurring_id IS NOT NULL")) {
    if (!inStream.has(p.id) && !(byHand.has(p.recurring_id) && fits.has(p.id))) await env.engine.upsert("transactions", { id: p.id, recurring_id: null });
  }
  return report;
}

/** The due date you typed, moved on by the payments after it; else what the payments say. */
function dueWith(edit: RecurringEdit, iv: Interval, lastDay: string, day: number | null, found: string): string {
  if (!edit.dueOn) return found;
  return lastDay <= (edit.dueAfter ?? "") ? edit.dueOn : dueAfterPaid(iv, edit.dueOn, lastDay, day);
}

/** Paid late or early, the next one is a period after the date it was due. */
function dueAfterPaid(iv: Interval, due: string, paid: string, day: number | null): string {
  let next = nextDue(iv, due, day);
  while (dayDiff(paid, next) > -iv.length / 3) next = nextDue(iv, next, day);
  return next;
}

interface Found {
  id: string;
  kind: RecurringKind;
  amount: number;
  name: string;
  insurance: boolean;
}

/** The same id on every device: it comes from the first payment, which every device has. */
function newId(env: RecurringEnv, taken: Set<string>, first: string): string {
  for (let i = 1; ; i++) {
    const id = i === 1 ? `rec:${first}` : `rec:${first}:${i}`;
    if (!taken.has(id) && !env.engine.get("recurring_series", id)) return id;
  }
}

/** The entry these payments already belong to: the one most of them point at, one you added for this payee, or one of the
 * same payee, interval and size. */
function matchSeries(existing: Row[], edits: Map<string, RecurringEdit>, taken: Set<string>, stream: Stream<Payment>, kind: RecurringKind, db: SqlDb): string | null {
  const open = existing.filter((s) => !taken.has(String(s["id"])) && (s["kind"] === "income") === (kind === "income") && !String(s["id"]).startsWith(LOAN) && !String(s["id"]).startsWith(PREMIUM) && !String(s["id"]).startsWith(CARD));
  const votes = new Map<string, number>();
  for (const p of stream.points) if (p.recurringId) votes.set(p.recurringId, (votes.get(p.recurringId) ?? 0) + 1);
  const voted = open.filter((s) => votes.has(String(s["id"]))).sort((a, b) => votes.get(String(b["id"]))! - votes.get(String(a["id"]))!)[0];
  if (voted) return String(voted["id"]);
  const last = stream.points[stream.points.length - 1]!;
  const payees = new Set(stream.points.map((p) => p.payee));
  const fits = open.find((s) => {
    const id = String(s["id"]);
    const amount = Number(s["amount_typical_paise"] ?? 0);
    if (s["interval"] !== stream.interval.name || (amount > 0 && !nearAmount(amount, last.amount, 50))) return false;
    if (typeof s["counterparty_id"] === "string") return payees.has(s["counterparty_id"]);
    return edits.get(id)?.manual === true && shareOwnWord(recurringName(db, id, null), last.name);
  });
  return fits ? String(fits["id"]) : null;
}

/** Loan EMIs and premium due dates from your tracker, unless payments for them were found. Returns the entries in use. */
async function fromTracker(env: RecurringEnv, today: string, found: Found[], edits: Map<string, RecurringEdit>): Promise<Set<string>> {
  const use = new Set<string>();
  const drop = async (id: string): Promise<void> => {
    if (env.engine.get("recurring_series", id)?.["deleted"] === 0) await env.engine.remove("recurring_series", id);
  };
  const paidLoans = new Set<string>();
  for (const l of env.db.all<{ id: string; lender: string; emi_paise: number | null; end_on: string | null }>("SELECT id, lender, emi_paise, end_on FROM loans WHERE deleted = 0 ORDER BY id")) {
    const id = LOAN + l.id;
    const emi = l.emi_paise ?? 0;
    const paid = found.find((f) => !paidLoans.has(f.id) && f.kind === "emi" && (nearAmount(f.amount, emi, 2) || (shareWord(l.lender, f.name) && nearAmount(f.amount, emi, 20))));
    if (paid) paidLoans.add(paid.id);
    if (paid || emi <= 0 || (l.end_on !== null && l.end_on < today)) {
      await drop(id);
      continue;
    }
    use.add(id);
    const have = env.engine.get("recurring_series", id);
    const e = edits.get(id) ?? {};
    await put(env, id, { counterparty_id: null, kind: e.kind ?? "emi", interval: e.interval ?? "monthly", amount_typical_paise: e.amountPaise ?? emi, tolerance_pct: SAME_AMOUNT_PCT, ...(have?.["deleted"] === 0 ? {} : { day_of_period: null, next_due_on: null, last_seen_on: null, active: 1 }) });
  }
  for (const a of env.db.all<{ id: string; name: string; premium_due_on: string | null }>("SELECT id, name, premium_due_on FROM other_assets WHERE deleted = 0 ORDER BY id")) {
    const id = PREMIUM + a.id;
    if (!a.premium_due_on || !/^\d{4}-\d{2}-\d{2}$/.test(a.premium_due_on) || found.some((f) => (f.insurance && shareWord(a.name, f.name)) || (f.kind === "bill" && shareOwnWord(a.name, f.name)))) {
      await drop(id);
      continue;
    }
    use.add(id);
    const have = env.engine.get("recurring_series", id);
    const e = edits.get(id) ?? {};
    // Your date holds for the period it was typed for; a later one in the tracker is the next period.
    const base = e.dueOn && Math.abs(dayDiff(e.dueOn, a.premium_due_on)) < intervalOf(e.interval ?? "yearly").length / 2 ? e.dueOn : a.premium_due_on;
    const later = typeof have?.["next_due_on"] === "string" && have["deleted"] === 0 && have["next_due_on"] > base;
    await put(env, id, {
      counterparty_id: null,
      kind: e.kind ?? "bill",
      interval: e.interval ?? "yearly",
      amount_typical_paise: e.amountPaise ?? null, // the tracker gives the date, not the amount
      tolerance_pct: SAME_AMOUNT_PCT,
      day_of_period: e.day ?? Number(a.premium_due_on.slice(8, 10)),
      ...(later ? {} : { next_due_on: base }),
      ...(have?.["deleted"] === 0 ? {} : { last_seen_on: null, active: 1 }),
    });
  }
  for (const s of env.db.all<{ id: string }>(`SELECT id FROM recurring_series WHERE deleted = 0 AND (id LIKE '${LOAN}%' OR id LIKE '${PREMIUM}%')`)) if (!use.has(s.id)) await drop(s.id);
  return use;
}

/** Bills the bank wrote about that no other entry stands for: a credit card or a loan with too few payments to see a pattern. */
async function fromBank(env: RecurringEnv, told: BillTold, edits: Map<string, RecurringEdit>, byHand: Set<string>): Promise<void> {
  const use = new Set<string>();
  const iv = intervalOf("monthly");
  for (const n of told.left()) {
    const id = n.cardId !== null ? CARD + n.cardId : TOLD + n.key;
    const have = env.engine.get("recurring_series", id);
    const edit = edits.get(id) ?? {};
    const day = edit.day ?? Number(n.dueOn.slice(8, 10));
    const bill = told.stand(n, edit, edit.dueOn ?? null, iv, day);
    use.add(id);
    byHand.add(id);
    await put(env, id, {
      counterparty_id: null,
      kind: edit.kind ?? n.kind,
      interval: "monthly",
      amount_typical_paise: bill.amount ?? edit.amountPaise ?? n.totalPaise,
      tolerance_pct: SAME_AMOUNT_PCT,
      day_of_period: day,
      next_due_on: bill.due,
      last_seen_on: bill.paidOn ?? (have?.["deleted"] === 0 ? (have["last_seen_on"] ?? null) : null),
      active: edit.stopped || bill.old ? 0 : 1,
    });
  }
  for (const s of env.db.all<{ id: string }>(`SELECT id FROM recurring_series WHERE deleted = 0 AND id LIKE '${TOLD}%'`)) if (!use.has(s.id)) await env.engine.remove("recurring_series", s.id);
}

/** An entry without a chain of payments: one you added or changed, or one from the tracker. A single payment that fits
 * marks it paid. A due date that is a whole period old moves on. */
async function followByHand(env: RecurringEnv, s: Row, edit: RecurringEdit, open: Payment[], today: string, known: Set<string>, hasPayments: boolean, told: BillTold): Promise<void> {
  const id = String(s["id"]);
  const iv = intervalOf(String(s["interval"]));
  const day = edit.day ?? (typeof s["day_of_period"] === "number" ? s["day_of_period"] : null);
  let due = typeof s["next_due_on"] === "string" ? s["next_due_on"] : null;
  let seen = typeof s["last_seen_on"] === "string" ? s["last_seen_on"] : null;
  const amount = Number(s["amount_typical_paise"] ?? 0);
  const name = recurringName(env.db, id, s["counterparty_id"]);
  const early = iv.months === 0 ? 3 : 10;
  const income = s["kind"] === "income";
  for (const p of open
    .filter((x) => (x.kind === "income") === income && x.recurringId !== id && (x.payee !== null && x.payee === s["counterparty_id"] ? true : shareOwnWord(name, x.name) || (s["kind"] === "emi" && nearAmount(x.amount, amount, 2) && shareWord(name, x.name))))
    .filter((x) => amount === 0 || nearAmount(x.amount, amount, s["kind"] === "bill" || s["kind"] === "card" ? 75 : 20))
    .sort((a, b) => (a.day < b.day ? -1 : 1))) {
    if ((due !== null && dayDiff(p.day, due) < -early) || (seen !== null && dayDiff(p.day, seen) < iv.min) || dayDiff(today, p.day) > iv.length + early) continue;
    seen = p.day;
    due = due !== null ? dueAfterPaid(iv, due, p.day, day) : nextDue(iv, p.day, day ?? Number(p.day.slice(8, 10)));
    await linkPayments(env, id, [p]);
  }
  while (due !== null && dayDiff(today, due) > iv.length) due = nextDue(iv, due, day);
  const active = edit.stopped ? 0 : edit.manual || known.has(id) || (hasPayments && seen !== null && dayDiff(today, seen) <= 2 * iv.length) ? 1 : 0;
  const bill = told.take({ id, kind: String(s["kind"]), name, amount, card: null, edit, due, iv, day });
  await put(env, id, {
    next_due_on: bill?.due ?? due,
    last_seen_on: bill?.paidOn && (seen === null || bill.paidOn > seen) ? bill.paidOn : seen,
    active: bill?.open && !edit.stopped ? 1 : active,
    ...(bill?.amount ? { amount_typical_paise: bill.amount } : bill && edit.amountPaise ? { amount_typical_paise: edit.amountPaise } : {}),
  });
}

/** The kind of active series a payee belongs to, for the recurrence rule layer. */
export function recurringKindOf(db: SqlDb, counterpartyId: string): string | null {
  return db.all<{ kind: string }>("SELECT kind FROM recurring_series WHERE deleted = 0 AND active = 1 AND counterparty_id = ? LIMIT 1", [counterpartyId])[0]?.kind ?? null;
}

// ------------------------------------------------------------------ what you can do

export interface RecurringInput {
  name: string;
  kind: RecurringKind;
  /** What it is for. The kind then follows from it. */
  purpose?: Purpose;
  /** Whole paise, or null when you do not know it. */
  amountPaise: number | null;
  interval: IntervalName;
  /** The next due date, YYYY-MM-DD, or null. */
  dueOn: string | null;
}

const MAX_NAME = 60;
const isDay = (d: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;

function check(input: RecurringInput): RecurringInput {
  const name = input.name.replace(/\s+/g, " ").trim().slice(0, MAX_NAME);
  if (name.length < 2) throw new Error("Enter a name, for example House rent");
  if (/\d(?:[ -]?\d){8,}/.test(name)) throw new Error("Do not type an account number here");
  if (input.amountPaise !== null && (!Number.isSafeInteger(input.amountPaise) || input.amountPaise <= 0)) throw new Error("Enter an amount above zero");
  if (!(RECURRING_KINDS as readonly string[]).includes(input.kind) || !INTERVALS.some((i) => i.name === input.interval)) throw new Error("Choose what it is and how often it comes");
  if (input.dueOn !== null && !isDay(input.dueOn)) throw new Error("Type the day as year-month-day, for example 2026-12-04");
  return { ...input, name, kind: input.purpose ? kindOfPurpose(input.purpose) : input.kind };
}

/** Add an entry yourself. Payments that fit it are found from then on. */
export async function addRecurring(env: RecurringEnv, input: RecurringInput): Promise<string> {
  const v = check(input);
  if (v.dueOn === null) throw new Error("Enter the next due date");
  const day = Number(v.dueOn.slice(8, 10));
  const id = await env.engine.upsert("recurring_series", {
    counterparty_id: null,
    kind: v.kind,
    interval: v.interval,
    amount_typical_paise: v.amountPaise,
    tolerance_pct: SAME_AMOUNT_PCT,
    day_of_period: day,
    next_due_on: v.dueOn,
    last_seen_on: null,
    active: 1,
  });
  await saveRecurringEdit(env, id, { manual: true, name: v.name, kind: v.kind, ...(v.purpose ? { purpose: v.purpose } : {}), interval: v.interval, day, ...(v.amountPaise !== null ? { amountPaise: v.amountPaise } : {}) });
  return id;
}

/** Change an entry. Only what differs from how it was is kept as yours, so the rest still follows your payments. */
export async function editRecurring(env: RecurringEnv, id: string, input: RecurringInput): Promise<void> {
  const v = check(input);
  const s = env.engine.get("recurring_series", id);
  if (!s || s["deleted"] === 1) throw new Error("This entry is no longer here");
  const edit = { ...recurringEdit(env.db, id) };
  if (v.name !== recurringName(env.db, id, s["counterparty_id"])) edit.name = v.name;
  if (v.kind !== s["kind"]) edit.kind = v.kind;
  if (v.interval !== s["interval"]) edit.interval = v.interval;
  if (v.amountPaise !== null && v.amountPaise !== s["amount_typical_paise"]) edit.amountPaise = v.amountPaise;
  if (v.dueOn !== null && v.dueOn !== s["next_due_on"]) Object.assign(edit, { day: Number(v.dueOn.slice(8, 10)), dueOn: v.dueOn, dueAfter: typeof s["last_seen_on"] === "string" ? s["last_seen_on"] : "" });
  await saveRecurringEdit(env, id, edit);
  await put(env, id, { kind: v.kind, interval: v.interval, amount_typical_paise: v.amountPaise ?? s["amount_typical_paise"] ?? null, ...(v.dueOn !== null ? { next_due_on: v.dueOn, day_of_period: Number(v.dueOn.slice(8, 10)) } : {}) });
}

/** Stop following an entry, or follow it again. Stopped entries are in no total and give no reminder. */
export async function setRecurringStopped(env: RecurringEnv, id: string, stopped: boolean): Promise<void> {
  await saveRecurringEdit(env, id, { ...recurringEdit(env.db, id), stopped });
  await put(env, id, { active: stopped ? 0 : 1 });
}

/** Five years of monthly payments. */
const PAID_LOG = 60;

/** How an entry was before "I paid this", to take a wrong tap back. */
export interface BeforePaid {
  id: string;
  edit: RecurringEdit;
  lastSeenOn: SqlValue;
  nextDueOn: SqlValue;
}

export async function undoPaid(env: RecurringEnv, b: BeforePaid): Promise<void> {
  await saveRecurringEdit(env, b.id, b.edit);
  await put(env, b.id, { last_seen_on: b.lastSeenOn, next_due_on: b.nextDueOn });
}

/** "I paid this": for a payment the app cannot see. The next due date moves on. */
export async function markRecurringPaid(env: RecurringEnv, id: string, day: string): Promise<BeforePaid> {
  const s = env.engine.get("recurring_series", id);
  if (!s || s["deleted"] === 1 || !isDay(day)) throw new Error("This entry is no longer here");
  const edit = recurringEdit(env.db, id);
  const iv: Interval = intervalOf(String(s["interval"]));
  const dom = edit.day ?? (typeof s["day_of_period"] === "number" ? s["day_of_period"] : null);
  const next = typeof s["next_due_on"] === "string" ? dueAfterPaid(iv, s["next_due_on"], day, dom) : nextDue(iv, day, dom);
  await saveRecurringEdit(env, id, {
    ...edit,
    paidOn: day,
    paidLog: [...(edit.paidLog ?? []).filter((p) => p.day !== day), { day, paise: Number(s["amount_typical_paise"] ?? 0) }].slice(-PAID_LOG),
  });
  const before: BeforePaid = { id, edit, lastSeenOn: s["last_seen_on"] ?? null, nextDueOn: s["next_due_on"] ?? null };
  await put(env, id, { last_seen_on: day, next_due_on: next });
  return before;
}

/** Remove an entry you added. One the app found can only be stopped, or it would be found again. */
export async function removeRecurring(env: RecurringEnv, id: string): Promise<void> {
  if (recurringEdit(env.db, id).manual !== true) return setRecurringStopped(env, id, true);
  await env.engine.remove("recurring_series", id);
  const row = editRow(env.db, id);
  if (row) await env.engine.remove("settings", row.id);
}
