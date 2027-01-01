/**
 * alerts: raise once, show once, dismiss or snooze, all synced (docs/05 agent 8; AC11.x).
 *
 * An alert has a stable id built from its kind and subject, so raising the same alert again
 * does nothing and a dismissed alert does not come back. Payloads hold ids and numbers only;
 * the text shown is built on this device, which can look names up.
 */
import type { SqlDb, SqlValue } from "../db/types";
import type { SyncEngine } from "../sync/engine";
import { addDays, dayDiff, toMs } from "./days";
import { istDay } from "./ledger";
import { accountBalance } from "./balances";
import { leastToPay } from "./bill-notices";
import { findHabits, habitChoice } from "./habits";
import { recurringName } from "./recurring";

export interface AlertEnv {
  db: SqlDb;
  engine: SyncEngine;
}

type Row = Record<string, SqlValue>;

export interface NewAlert {
  /** Subject of the alert: the same key never raises two alerts. */
  key: string;
  kind: string;
  refTable?: string;
  refId?: string;
  dueAt: string;
  payload: Record<string, string | number | null>;
}

export async function raiseAlert(env: AlertEnv, a: NewAlert): Promise<boolean> {
  const id = `alert:${a.key}`;
  if (env.engine.get("alerts", id)) return false;
  await env.engine.upsert("alerts", {
    id,
    kind: a.kind,
    ref_table: a.refTable ?? null,
    ref_id: a.refId ?? null,
    due_at: a.dueAt,
    payload: JSON.stringify(a.payload),
    status: "pending",
    notified_at: null,
  });
  return true;
}

/** 08:00 IST of a day, as an instant. */
export const at8am = (day: string): string => new Date(Date.parse(`${day}T08:00:00+05:30`)).toISOString();

/** 18:00 IST of a day, as an instant. */
const at6pm = (day: string): string => new Date(Date.parse(`${day}T18:00:00+05:30`)).toISOString();

export const DUE_SOON_DAYS = 3;
export const LOW_BALANCE_DAYS = 7;
/** A payment that did not arrive stays this long after its day; then Recurring has it under "Not seen yet". */
const LATE_DAYS = 3;
/** A bill stays longer: it is the one not to miss. */
const LATE_BILL_DAYS = 30;
const LATE_RAISE_DAYS = 7;

/** An investment goes out by itself and costs nothing when it is late. A weekly payment comes again too soon to chase. */
const isBill = (kind: string, interval: string): boolean => kind !== "sip" && interval !== "weekly";

/**
 * The days a payment is told about, counted from its due date (CR-099, decision 035): early for one that comes a few times a
 * year, three days before, on the day, and after it until it is paid. A subscription renews by itself, so it is asked about once.
 */
function reminderDays(kind: string, interval: string): number[] {
  if (kind === "sip") return [-DUE_SOON_DAYS];
  if (interval === "weekly") return [-DUE_SOON_DAYS, 0];
  const early = interval === "yearly" ? [-30, -7] : interval === "halfyearly" ? [-14] : interval === "quarterly" ? [-7] : [];
  return [...early, -DUE_SOON_DAYS, 0, ...(kind === "subscription" ? [3] : [1, 3, 7])];
}
const reminderTimes = (kind: string, interval: string, due: string): number[] => reminderDays(kind, interval).map((n) => Date.parse(at8am(addDays(due, n))));

const dueSeries = (db: SqlDb): Row[] => db.all<Row>("SELECT * FROM recurring_series WHERE deleted = 0 AND active = 1 AND next_due_on IS NOT NULL AND kind != 'income'");

/** What is due from each account in the next 7 days, and the last of those days. */
function duesByAccount(db: SqlDb, today: string): Map<string, { total: number; lastDue: string }> {
  const out = new Map<string, { total: number; lastDue: string }>();
  for (const s of dueSeries(db)) {
    const due = String(s["next_due_on"]);
    const left = dayDiff(due, today);
    if (left < 0 || left > LOW_BALANCE_DAYS) continue;
    const account = accountOfSeries(db, String(s["id"]), s["counterparty_id"] ?? null);
    if (!account) continue;
    const have = out.get(account);
    out.set(account, { total: (have?.total ?? 0) + Number(s["amount_typical_paise"] ?? 0), lastDue: have && have.lastDue > due ? have.lastDue : due });
  }
  return out;
}

/** Dues in the next days (EMI, subscription, bill): one alert per due date, told about more than once until it is paid
 * (reminderDays), at 08:00 IST. Also a low-balance alert when the dues of an account are more than its last
 * known balance (AC11.2), and the friendly note about a shop you pay on that day of most weeks. */
export async function raiseDueAlerts(env: AlertEnv, now: number): Promise<number> {
  const today = istDay(new Date(now).toISOString());
  let raised = 0;
  const series = dueSeries(env.db);
  for (const s of series) {
    const due = String(s["next_due_on"]);
    const left = dayDiff(due, today);
    const [kind, interval] = [String(s["kind"]), String(s["interval"])];
    const first = reminderDays(kind, interval)[0]!;
    if (left < (isBill(kind, interval) ? -LATE_RAISE_DAYS : 0) || left > Math.max(LOW_BALANCE_DAYS, -first)) continue;
    if (interval === "weekly" && left > DUE_SOON_DAYS) continue; // or a weekly one would always be in the list
    const ok = await raiseAlert(env, {
      key: `due_soon:${String(s["id"])}:${due}`,
      kind: "due_soon",
      refTable: "recurring_series",
      refId: String(s["id"]),
      dueAt: at8am(addDays(due, first)),
      payload: { series_id: String(s["id"]), due_on: due, amount_paise: Number(s["amount_typical_paise"] ?? 0), series_kind: String(s["kind"]) },
    });
    if (ok) raised += 1;
  }
  for (const [account, { total, lastDue }] of duesByAccount(env.db, today)) {
    const balance = lastBalance(env.db, account);
    if (balance === null || total <= balance) continue;
    const ok = await raiseAlert(env, {
      key: `low_balance:${account}:${lastDue}`, // once for the same payments, not every day
      kind: "low_balance",
      refTable: "accounts",
      refId: account,
      dueAt: new Date(now).toISOString(),
      payload: { account_id: account, balance_paise: balance, dues_paise: total },
    });
    if (ok) raised += 1;
  }
  for (const h of findHabits(env.db, now)) {
    if (dayDiff(h.nextOn, today) > DUE_SOON_DAYS || habitChoice(env.db, h.payeeId).off) continue;
    const ok = await raiseAlert(env, {
      key: `regular_spend:${h.payeeId}:${h.nextOn}`,
      kind: "regular_spend",
      refTable: "counterparties",
      refId: h.payeeId,
      dueAt: at6pm(addDays(h.nextOn, -1)),
      payload: { payee_id: h.payeeId, on: h.nextOn, low_paise: h.lowPaise, high_paise: h.highPaise, monthly_paise: h.monthlyPaise },
    });
    if (ok) raised += 1;
  }
  return raised;
}

/** The account that paid a series last. */
function accountOfSeries(db: SqlDb, seriesId: string, counterpartyId: SqlValue): string | null {
  const row = db.all<{ account_id: string | null }>(
    "SELECT account_id FROM transactions WHERE deleted = 0 AND recurring_id = ? AND account_id IS NOT NULL ORDER BY datetime(occurred_at) DESC, id DESC LIMIT 1",
    [seriesId],
  )[0];
  if (row?.account_id) return row.account_id;
  if (typeof counterpartyId !== "string") return null;
  return db.all<{ account_id: string | null }>("SELECT account_id FROM transactions WHERE deleted = 0 AND counterparty_id = ? AND account_id IS NOT NULL ORDER BY occurred_at DESC LIMIT 1", [counterpartyId])[0]?.account_id ?? null;
}

/** The balance of the account now: the latest one a bank message or you gave, plus the payments after it. */
export function lastBalance(db: SqlDb, accountId: string): number | null {
  return accountBalance(db, accountId).balancePaise;
}

export interface Notification {
  alertId: string;
  kind: string;
  title: string;
  body: string;
}

/** An alert that is still to come, handed to the phone so that it shows also when the app stays closed. */
export interface PlannedNotification {
  /** The alerts it stands for. A payment that is told about more than once has its time behind the id. */
  alertIds: string[];
  at: number;
  title: string;
  body: string;
}

export interface Notifier {
  show(n: Notification): Promise<void> | void;
  /** Alerts the phone has already shown from the plan. */
  told?(now: number): Promise<string[]>;
  /** Replaces the whole plan. */
  plan?(list: PlannedNotification[]): Promise<void>;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-12-19" as "19 Dec 2026". */
const dayWords = (day: string): string => `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1] ?? ""} ${day.slice(0, 4)}`;
const rupees = (paise: number): string => `Rs ${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const weekdayName = (day: string): string => WEEKDAYS[new Date(toMs(day)).getUTCDay()]!;
/** "Rs 500 to Rs 600", or "about Rs 550" when it hardly changes. */
const between = (low: number, high: number): string => (low === high ? `about ${rupees(low)}` : `${rupees(low)} to ${rupees(high)}`);

/** What an alert is about now. A SIP is found as a repeating payment, so its alert is stored as due_soon; it is shown, and
 * switched on or off, as an upcoming investment. */
export function alertKind(db: SqlDb, a: Row): string {
  const kind = String(a["kind"]);
  if (kind !== "due_soon") return kind;
  return db.all<{ kind: string }>("SELECT kind FROM recurring_series WHERE id = ?", [String(a["ref_id"])])[0]?.kind === "sip" ? "investment_due" : kind;
}

export const payloadOf = (a: Row): Record<string, unknown> => {
  try {
    return JSON.parse(String(a["payload"] ?? "{}")) as Record<string, unknown>;
  } catch {
    return {};
  }
};

/** The plain-words title and body of an alert. */
export function textFor(db: SqlDb, kind: string, p: Record<string, unknown>, now?: number): { title: string; body: string } {
  const name = (seriesId: unknown): string => {
    const s = db.all<{ counterparty_id: string | null }>("SELECT counterparty_id FROM recurring_series WHERE id = ?", [String(seriesId)])[0];
    return s ? recurringName(db, String(seriesId), s.counterparty_id) : "A payment";
  };
  switch (kind) {
    case "due_soon": {
      const due = String(p["due_on"]);
      // The bank may have named the amount after the alert was made.
      const s = db.all<{ amount: number | null }>("SELECT amount_typical_paise AS amount FROM recurring_series WHERE id = ? AND next_due_on = ?", [String(p["series_id"]), due])[0];
      const paise = Number(s?.amount ?? p["amount_paise"]);
      const what = `${name(p["series_id"])}${paise > 0 ? `: ${rupees(paise)}` : ""}`;
      const min = leastToPay(db, due, paise);
      const least = min === null ? "" : ` The least to pay is ${rupees(min)}.`;
      const left = now === undefined ? 1 : dayDiff(due, istDay(new Date(now).toISOString()));
      if (left < 0) return { title: "Did you pay this?", body: `${what} was due on ${dayWords(due)}. The app has not seen a payment yet.${least}` };
      if (left === 0) return { title: "Payment due today", body: `${what} is due today.${least}` };
      return { title: "Payment due soon", body: `${what} is due on ${dayWords(due)}.${least}` };
    }
    case "investment_due":
      return { title: "Your upcoming investment", body: `${name(p["series_id"])}${Number(p["amount_paise"]) > 0 ? `: ${rupees(Number(p["amount_paise"]))}` : ""} goes out on ${dayWords(String(p["due_on"]))}.` };
    case "regular_spend": {
      const c = db.all<{ name: string; alias: string | null }>("SELECT name, alias FROM counterparties WHERE id = ?", [String(p["payee_id"])])[0];
      const day = weekdayName(String(p["on"]));
      return {
        title: `${day} is your day for ${c?.alias || c?.name || "a regular shop"}`,
        body: `It is usually ${between(Number(p["low_paise"]), Number(p["high_paise"]))}, about ${rupees(Number(p["monthly_paise"]))} a month.`,
      };
    }
    case "sip_unconfirmed":
      return { title: "SIP not in your statement yet", body: `A SIP of ${rupees(Number(p["amount_paise"]))} was paid, but your investment statement does not show it. A newer statement may have it.` };
    case "low_balance":
      return { title: "Low balance", body: `Dues of ${rupees(Number(p["dues_paise"]))} in the next days are more than your balance of ${rupees(Number(p["balance_paise"]))}.` };
    case "balance_gap":
      return { title: "A transaction may be missing", body: `Your balance is ${rupees(Math.abs(Number(p["gap_paise"])))} ${Number(p["gap_paise"]) > 0 ? "higher" : "lower"} than the transactions explain.` };
    case "price_change":
      return { title: "Price changed", body: `${name(p["series_id"])} went from ${rupees(Number(p["old_paise"]))} to ${rupees(Number(p["new_paise"]))}.` };
    case "unusual_spend":
      return { title: "Unusual spend", body: `A payment of ${rupees(Number(p["amount_paise"]))} is more than three times your usual for its category.` };
    case "emi_mismatch":
      return { title: "EMI amount differs", body: `An EMI of ${rupees(Number(p["paid_paise"]))} was paid but your loan says ${rupees(Number(p["expected_paise"]))}.` };
    case "salary_missing":
      return { title: "Salary not seen yet", body: "No salary credit has arrived by the usual day." };
    default:
      return { title: "Reminder", body: "Open Arthashastra to see this." };
  }
}

/** Every alert the app can give, with the rule behind it in plain words. */
export const ALERT_KINDS: { kind: string; label: string; help: string }[] = [
  { kind: "investment_due", label: "Upcoming investments", help: "A SIP or other regular investment goes out in the next 3 days" },
  { kind: "due_soon", label: "Payments due soon", help: "A bill, EMI, subscription, rent or card bill: 3 days before, on the day, and again after it until it is paid. A yearly one also a month before" },
  { kind: "regular_spend", label: "Regular expenses", help: "The evening before a shop you pay on the same day of most weeks, with the usual cost" },
  { kind: "low_balance", label: "Low balance", help: "Payments of the next 7 days are more than the balance of the account" },
  { kind: "price_change", label: "Price changes", help: "A steady payment changed by more than 5 percent" },
  { kind: "unusual_spend", label: "Unusual spending", help: "A payment is more than 3 times your usual for its category" },
  { kind: "balance_gap", label: "Missing transactions", help: "The balance from your bank does not match the payments" },
  { kind: "emi_mismatch", label: "EMI differs", help: "An EMI paid is not what your loan says" },
  { kind: "salary_missing", label: "Salary not seen", help: "No salary 3 days after the usual day" },
  { kind: "sip_unconfirmed", label: "SIP not confirmed", help: "A SIP was paid but your investment statement does not show it" },
];
const MUTED_KEY = "notify_muted";

/** Alert kinds you switched off. They still appear in the Alerts list, but no notification is shown. */
export function mutedKinds(db: SqlDb): string[] {
  const row = db.all<{ value: string }>("SELECT value FROM settings WHERE deleted = 0 AND key = ?", [MUTED_KEY])[0];
  return row ? (JSON.parse(row.value) as string[]) : [];
}

export async function setKindMuted(env: AlertEnv, kind: string, muted: boolean): Promise<void> {
  const row = env.db.all<{ id: string }>("SELECT id FROM settings WHERE deleted = 0 AND key = ?", [MUTED_KEY])[0];
  const next = new Set(mutedKinds(env.db));
  if (muted) next.add(kind);
  else next.delete(kind);
  await env.engine.upsert("settings", { ...(row ? { id: row.id } : {}), key: MUTED_KEY, value: JSON.stringify([...next].sort()) });
}

/**
 * Show every alert that is due and not yet shown, once. Run by the Android background task at
 * 08:00 IST and when the app opens. A snoozed alert is shown again when its time comes.
 */
export async function notifyDue(env: AlertEnv, notifier: Notifier, now: number): Promise<number> {
  const waiting = env.db.all<Row>(
    "SELECT * FROM alerts WHERE deleted = 0 AND status IN ('pending','snoozed') AND (notified_at IS NULL OR kind = 'due_soon') AND due_at <= ? ORDER BY due_at, id",
    [new Date(now).toISOString()],
  );
  const due = waiting.flatMap((a) => {
    const at = a["kind"] === "due_soon" ? reminderNow(env.db, a, now) : Date.parse(String(a["due_at"]));
    return at === null || !stillTrue(env.db, a, now) ? [] : [{ id: String(a["id"]), at, first: a["notified_at"] === null, kind: alertKind(env.db, a), payload: payloadOf(a) }];
  });
  const muted = new Set(mutedKinds(env.db));
  const already = (await notifier.told?.(now)) ?? [];
  const phoneTold = (a: { id: string; at: number; first: boolean }): boolean =>
    already.some((key) => (key === a.id ? a.first : key.startsWith(`${a.id}@`) && Number(key.slice(a.id.length + 1)) >= a.at));
  const told = due.filter((a) => !muted.has(a.kind) && !phoneTold(a));
  // Several regular shops on one day are one notification, so they never pile up.
  const regular = told.filter((a) => a.kind === "regular_spend");
  let shown = 0;
  for (const a of told) {
    if (regular.length > 1 && a.kind === "regular_spend") {
      if (a !== regular[0]) continue;
      const names = regular.map((r) => textFor(env.db, r.kind, r.payload).title.replace(/^.* is your day for /, ""));
      await notifier.show({ alertId: a.id, kind: a.kind, title: "Your regular expenses", body: `Coming up: ${names.join(", ")}. Open Arthashastra to see the usual costs.` });
    } else await notifier.show({ alertId: a.id, kind: a.kind, ...textFor(env.db, a.kind, a.payload, now) });
    shown += 1;
  }
  for (const a of due) await env.engine.upsert("alerts", { id: a.id, status: "pending", notified_at: new Date(now).toISOString() });
  await notifier.plan?.(planAhead(env.db, now));
  return shown;
}

/** The reminder of a payment whose time has come and that was not told yet: its time, or null. */
function reminderNow(db: SqlDb, a: Row, now: number): number | null {
  const told = typeof a["notified_at"] === "string" ? Date.parse(a["notified_at"]) : null;
  const from = Date.parse(String(a["due_at"]));
  const s = db.all<{ kind: string; interval: string }>("SELECT kind, interval FROM recurring_series WHERE id = ?", [String(a["ref_id"])])[0];
  if (!s) return null;
  // Told for the first time, or again after a snooze. Otherwise the newest reminder that came after the last one.
  const times = [...(told === null ? [from] : []), ...reminderTimes(s.kind, s.interval, String(payloadOf(a)["due_on"]))].filter((t) => t <= now && t >= from && (told === null || t > told));
  return times.length > 0 ? Math.max(...times) : null;
}

const PLAN_DAYS = 30;
const PLAN_MOST = 30;

/**
 * The notifications of the next 30 days, known from the due dates and the regular shops. They wait in the phone outside
 * the encrypted database, so they name no payee and no amount.
 */
export function planAhead(db: SqlDb, now: number): PlannedNotification[] {
  const muted = new Set(mutedKinds(db));
  const found: { id: string; kind: string; at: string; day: string }[] = [];
  for (const s of dueSeries(db)) {
    const due = String(s["next_due_on"]);
    const [series, interval] = [String(s["kind"]), String(s["interval"])];
    const kind = series === "sip" ? "investment_due" : "due_soon";
    const id = `alert:due_soon:${String(s["id"])}:${due}`;
    const have = db.all<Row>("SELECT status, due_at, notified_at FROM alerts WHERE id = ? AND deleted = 0", [id])[0];
    if (muted.has(kind) || have?.["status"] === "dismissed") continue;
    const snoozed = have?.["status"] === "snoozed" && typeof have["due_at"] === "string" ? Date.parse(have["due_at"]) : null;
    const times = reminderTimes(series, interval, due).filter((t) => t > (snoozed ?? now));
    for (const t of snoozed === null ? times : [snoozed, ...times]) found.push({ id: `${id}@${t}`, kind, at: new Date(t).toISOString(), day: due });
  }
  const add = (key: string, kind: string, at: string, day: string): void => {
    const id = `alert:${key}`;
    const have = db.all<Row>("SELECT status, due_at, notified_at FROM alerts WHERE id = ? AND deleted = 0", [id])[0];
    if (muted.has(kind) || have?.["status"] === "dismissed" || (have !== undefined && have["notified_at"] !== null)) return;
    found.push({ id, kind, at: typeof have?.["due_at"] === "string" ? have["due_at"] : at, day });
  };
  for (const h of findHabits(db, now)) if (!habitChoice(db, h.payeeId).off) add(`regular_spend:${h.payeeId}:${h.nextOn}`, "regular_spend", at6pm(addDays(h.nextOn, -1)), h.nextOn);
  const groups = new Map<string, typeof found>();
  for (const f of found) {
    const at = Date.parse(f.at);
    if (at <= now || at > now + PLAN_DAYS * 86_400_000) continue;
    const key = `${f.kind}|${at}|${Math.sign(dayDiff(istDay(f.at), f.day))}`;
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  const words = (kind: string, n: number, day: string, on: string): { title: string; body: string } => {
    if (kind === "investment_due") return { title: n === 1 ? "Your upcoming investment" : `${n} upcoming investments`, body: `Going out on ${dayWords(day)}. Open Arthashastra to see the details.` };
    if (kind === "regular_spend") return { title: n === 1 ? "A regular expense is coming up" : `${n} regular expenses are coming up`, body: `${weekdayName(day)} is your usual day. Open Arthashastra to see what it usually costs.` };
    if (on > day) return { title: n === 1 ? "Did you pay this?" : `Did you pay these ${n}?`, body: n === 1 ? `A payment was due on ${dayWords(day)}. Open Arthashastra to check.` : "Their due dates have passed. Open Arthashastra to check." };
    if (on === day) return { title: n === 1 ? "Payment due today" : `${n} payments due today`, body: "Open Arthashastra to see the details." };
    return { title: n === 1 ? "Payment due soon" : `${n} payments due soon`, body: `Due on ${dayWords(day)}. Open Arthashastra to see the details.` };
  };
  return [...groups.values()]
    .map((g) => ({ alertIds: g.map((f) => f.id), at: Date.parse(g[0]!.at), ...words(g[0]!.kind, g.length, g.map((f) => f.day).sort()[0]!, istDay(g[0]!.at)) }))
    .sort((a, b) => a.at - b.at)
    .slice(0, PLAN_MOST);
}

export async function dismissAlert(env: AlertEnv, id: string): Promise<void> {
  await env.engine.upsert("alerts", { id, status: "dismissed" });
}

/** Hide an alert until a time; then it is shown again (AC11.3). */
export async function snoozeAlert(env: AlertEnv, id: string, untilIso: string): Promise<void> {
  await env.engine.upsert("alerts", { id, status: "snoozed", due_at: untilIso, notified_at: null });
}

/** An alert that only tells you about something leaves the list after this many days. */
const KEEP_DAYS = 30;
/** Whether an alert still says something true and useful. One that does not is left out, never deleted: what you dismissed
 * stays dismissed, and the same alert is not raised twice. */
function stillTrue(db: SqlDb, a: Row, now: number): boolean {
  const today = istDay(new Date(now).toISOString());
  const p = payloadOf(a);
  const ref = String(a["ref_id"] ?? "");
  const live = (): boolean => db.all("SELECT 1 FROM transactions WHERE id = ? AND deleted = 0 AND status != 'excluded'", [ref]).length > 0;
  switch (String(a["kind"])) {
    case "due_soon": {
      // Paid: the entry has moved on to its next date. Stopped, removed or given another date: nothing to remind about.
      const s = db.all<Row>("SELECT next_due_on, active, deleted, kind, interval FROM recurring_series WHERE id = ?", [ref])[0];
      return s !== undefined && s["deleted"] === 0 && s["active"] === 1 && s["next_due_on"] === p["due_on"] && dayDiff(today, String(p["due_on"])) <= (isBill(String(s["kind"]), String(s["interval"])) ? LATE_BILL_DAYS : LATE_DAYS);
    }
    case "regular_spend": {
      const on = String(p["on"]);
      if (on < today || habitChoice(db, ref).off) return false;
      const from = addDays(on, -1); // you went a day early
      return !db.all<{ occurred_at: string }>("SELECT occurred_at FROM transactions WHERE deleted = 0 AND status != 'excluded' AND direction = 'debit' AND counterparty_id = ? AND datetime(occurred_at) >= datetime(?)", [ref, `${from}T00:00:00+05:30`]).length;
    }
    case "low_balance": {
      // Only the latest of an account, and only while it still falls short.
      const newer = db.all("SELECT 1 FROM alerts WHERE deleted = 0 AND kind = 'low_balance' AND ref_id = ? AND id > ? LIMIT 1", [ref, String(a["id"])]).length > 0;
      const balance = lastBalance(db, ref);
      return !newer && balance !== null && (duesByAccount(db, today).get(ref)?.total ?? 0) > balance;
    }
    case "salary_missing": {
      const month = today.slice(0, 7);
      if (Number(p["month"]) !== Number(month.replace("-", ""))) return false;
      return !db.all<{ occurred_at: string }>("SELECT occurred_at FROM transactions WHERE deleted = 0 AND direction = 'credit' AND category_id = 'cat:income.salary' ORDER BY datetime(occurred_at) DESC LIMIT 1").some((t) => istDay(t.occurred_at).startsWith(month));
    }
    case "sip_unconfirmed":
      if (db.all("SELECT 1 FROM investment_txns WHERE deleted = 0 AND matched_transaction_id = ?", [ref]).length > 0) return false;
      break;
  }
  if (a["ref_table"] === "transactions" && !live()) return false;
  return typeof a["due_at"] !== "string" || now - Date.parse(a["due_at"]) <= KEEP_DAYS * 86_400_000;
}

/** A low balance with the figures of now, not of the day it was noticed. */
const shortNow = (db: SqlDb, a: Row, now: number): Record<string, unknown> => ({
  ...payloadOf(a),
  balance_paise: lastBalance(db, String(a["ref_id"])),
  dues_paise: duesByAccount(db, istDay(new Date(now).toISOString())).get(String(a["ref_id"]))?.total ?? 0,
});

/** Alerts to show in the app: not dismissed, not waiting for a snooze to end, and still true. */
export function openAlerts(db: SqlDb, now: number): Row[] {
  return db
    .all<Row>("SELECT * FROM alerts WHERE deleted = 0 AND status != 'dismissed' AND NOT (status = 'snoozed' AND due_at > ?) ORDER BY due_at DESC, id", [new Date(now).toISOString()])
    .filter((a) => stillTrue(db, a, now))
    .map((a) => (a["kind"] === "low_balance" ? { ...a, payload: JSON.stringify(shortNow(db, a, now)) } : a));
}
