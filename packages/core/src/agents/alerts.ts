/**
 * alerts: raise once, show once, dismiss or snooze, all synced (docs/05 agent 8; AC11.x).
 *
 * An alert has a stable id built from its kind and subject, so raising the same alert again
 * does nothing and a dismissed alert does not come back. Payloads hold ids and numbers only;
 * the text shown is built on this device, which can look names up.
 */
import type { SqlDb, SqlValue } from "../db/types";
import type { SyncEngine } from "../sync/engine";
import { addDays, dayDiff } from "./days";
import { istDay } from "./ledger";
import { accountBalance } from "./balances";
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

export const DUE_SOON_DAYS = 3;
export const LOW_BALANCE_DAYS = 7;

/** Dues in the next days (EMI, subscription, bill): one alert per due date, shown at 08:00 IST
 * three days before. Also a low-balance alert when the dues of an account are more than its last
 * known balance (AC11.2). */
export async function raiseDueAlerts(env: AlertEnv, now: number): Promise<number> {
  const today = istDay(new Date(now).toISOString());
  let raised = 0;
  const series = env.db.all<Row>("SELECT * FROM recurring_series WHERE deleted = 0 AND active = 1 AND next_due_on IS NOT NULL AND kind != 'income'");
  const dues = new Map<string, number>(); // account -> dues within the window
  for (const s of series) {
    const due = String(s["next_due_on"]);
    const left = dayDiff(due, today);
    if (left < 0 || left > LOW_BALANCE_DAYS) continue;
    const account = accountOfSeries(env.db, String(s["id"]), s["counterparty_id"] ?? null);
    if (account) dues.set(account, (dues.get(account) ?? 0) + Number(s["amount_typical_paise"] ?? 0));
    const ok = await raiseAlert(env, {
      key: `due_soon:${String(s["id"])}:${due}`,
      kind: "due_soon",
      refTable: "recurring_series",
      refId: String(s["id"]),
      dueAt: at8am(addDays(due, -DUE_SOON_DAYS)),
      payload: { series_id: String(s["id"]), due_on: due, amount_paise: Number(s["amount_typical_paise"] ?? 0), series_kind: String(s["kind"]) },
    });
    if (ok) raised += 1;
  }
  for (const [account, total] of dues) {
    const balance = lastBalance(env.db, account);
    if (balance === null || total <= balance) continue;
    const ok = await raiseAlert(env, {
      key: `low_balance:${account}:${today}`,
      kind: "low_balance",
      refTable: "accounts",
      refId: account,
      dueAt: new Date(now).toISOString(),
      payload: { account_id: account, balance_paise: balance, dues_paise: total },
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

/** The balance after the latest transaction of an account that states one. */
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

export interface Notifier {
  show(n: Notification): Promise<void> | void;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-12-19" as "19 Dec 2026". */
const dayWords = (day: string): string => `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1] ?? ""} ${day.slice(0, 4)}`;
const rupees = (paise: number): string => `Rs ${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

/** The plain-words title and body of an alert. */
export function textFor(db: SqlDb, kind: string, p: Record<string, unknown>): { title: string; body: string } {
  const name = (seriesId: unknown): string => {
    const s = db.all<{ counterparty_id: string | null }>("SELECT counterparty_id FROM recurring_series WHERE id = ?", [String(seriesId)])[0];
    return s ? recurringName(db, String(seriesId), s.counterparty_id) : "A payment";
  };
  switch (kind) {
    case "due_soon":
      return { title: "Payment due soon", body: `${name(p["series_id"])}${Number(p["amount_paise"]) > 0 ? `: ${rupees(Number(p["amount_paise"]))}` : ""} is due on ${dayWords(String(p["due_on"]))}.` };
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

/**
 * Show every alert that is due and not yet shown, once. Run by the Android background task at
 * 08:00 IST and when the app opens. A snoozed alert is shown again when its time comes.
 */
export const ALERT_KINDS: { kind: string; label: string; help: string }[] = [
  { kind: "due_soon", label: "Payments due soon", help: "Bills, EMIs and subscriptions in the next 3 days" },
  { kind: "low_balance", label: "Low balance", help: "Dues are more than your balance" },
  { kind: "balance_gap", label: "Missing transactions", help: "Your balance does not match the transactions" },
  { kind: "price_change", label: "Price changes", help: "A subscription or bill changed its amount" },
  { kind: "unusual_spend", label: "Unusual spending", help: "A payment far above your usual" },
  { kind: "emi_mismatch", label: "EMI differs", help: "An EMI paid is not what your loan says" },
  { kind: "salary_missing", label: "Salary not seen", help: "No salary credit by the usual day" },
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

export async function notifyDue(env: AlertEnv, notifier: Notifier, now: number): Promise<number> {
  const due = env.db.all<Row>(
    "SELECT * FROM alerts WHERE deleted = 0 AND status IN ('pending','snoozed') AND notified_at IS NULL AND due_at <= ? ORDER BY due_at, id",
    [new Date(now).toISOString()],
  );
  const muted = new Set(mutedKinds(env.db));
  for (const a of due) {
    if (muted.has(String(a["kind"]))) {
      await env.engine.upsert("alerts", { id: String(a["id"]), status: "pending", notified_at: new Date(now).toISOString() });
      continue;
    }
    const { title, body } = textFor(env.db, String(a["kind"]), JSON.parse(String(a["payload"] ?? "{}")) as Record<string, unknown>);
    await notifier.show({ alertId: String(a["id"]), kind: String(a["kind"]), title, body });
    await env.engine.upsert("alerts", { id: String(a["id"]), status: "pending", notified_at: new Date(now).toISOString() });
  }
  return due.filter((a) => !muted.has(String(a["kind"]))).length;
}

export async function dismissAlert(env: AlertEnv, id: string): Promise<void> {
  await env.engine.upsert("alerts", { id, status: "dismissed" });
}

/** Hide an alert until a time; then it is shown again (AC11.3). */
export async function snoozeAlert(env: AlertEnv, id: string, untilIso: string): Promise<void> {
  await env.engine.upsert("alerts", { id, status: "snoozed", due_at: untilIso, notified_at: null });
}

/** Alerts to show in the app: not dismissed, not waiting for a snooze to end. */
export function openAlerts(db: SqlDb, now: number): Row[] {
  return db.all<Row>(
    "SELECT * FROM alerts WHERE deleted = 0 AND status != 'dismissed' AND NOT (status = 'snoozed' AND due_at > ?) ORDER BY due_at DESC, id",
    [new Date(now).toISOString()],
  );
}
