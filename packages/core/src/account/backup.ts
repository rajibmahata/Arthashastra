// Export and backup (AC16.1). CSV is for reading elsewhere. The backup file is the whole device
// database sealed with the Data Key, so it is useless without the account password or recovery.
import { lock, unlock } from "../crypto/index";
import { SYNCED_TABLES } from "../db/schema";
import type { Row, SqlDb } from "../db/types";
import { istDay } from "../agents/ledger";
import type { SyncEngine } from "../sync/engine";

const enc = new TextEncoder();
const dec = new TextDecoder();
/** No user id inside: the key alone decides who can open it, so a fresh device of the same account can. */
const AD = enc.encode("arthashastra:backup:v1");

export class BadBackup extends Error {}

// ------------------------------------------------------------------ CSV

/** Paise as rupees with two decimals, by integer arithmetic only. */
export function rupees(paise: number): string {
  const whole = Math.trunc(paise / 100);
  return `${whole}.${String(paise % 100).padStart(2, "0")}`;
}

/** A cell that starts with = + - @ would run as a formula in a spreadsheet; a quote stops that. */
export function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

const HEADER = ["Date", "Time", "Account", "Payee", "Category", "Flow", "Direction", "Amount (INR)", "Mode", "Status", "Notes"];

export function transactionsCsv(db: SqlDb): string {
  const rows = db.all<Row>(
    `SELECT t.occurred_at, t.amount_paise, t.direction, t.mode, t.flow_type, t.status, t.notes,
            c.name AS payee, cat.name AS category, a.last4 AS last4
       FROM transactions t
       LEFT JOIN counterparties c ON c.id = t.counterparty_id
       LEFT JOIN categories cat ON cat.id = t.category_id
       LEFT JOIN accounts a ON a.id = t.account_id
      WHERE t.deleted = 0 ORDER BY t.occurred_at, t.id`,
  );
  const s = (v: unknown): string => (typeof v === "string" ? v : "");
  const lines = [HEADER.join(",")];
  for (const r of rows) {
    const at = s(r["occurred_at"]);
    const time = new Date(Date.parse(at) + 330 * 60_000).toISOString().slice(11, 16);
    lines.push(
      [
        istDay(at),
        time,
        r["last4"] ? `xx${s(r["last4"])}` : "",
        s(r["payee"]),
        s(r["category"]),
        s(r["flow_type"]),
        s(r["direction"]),
        rupees(Number(r["amount_paise"])),
        s(r["mode"]),
        s(r["status"]),
        s(r["notes"]),
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return lines.join("\r\n") + "\r\n";
}

// ------------------------------------------------------------------ backup file

/** Every live row of every synced table, sealed with the Data Key. Device-only tables are left out. */
export async function exportBackup(db: SqlDb, dk: Uint8Array): Promise<Uint8Array> {
  const rows: { table: string; row: Row }[] = [];
  for (const table of SYNCED_TABLES) {
    for (const row of db.all(`SELECT * FROM ${table} WHERE deleted = 0 ORDER BY id`)) rows.push({ table, row });
  }
  return lock(dk, enc.encode(JSON.stringify({ version: 1, rows })), AD);
}

export interface RestoreReport {
  restored: number;
  skipped: number;
}

/** Puts back what this device does not have. A row already here is never overwritten. */
export async function importBackup(engine: SyncEngine, db: SqlDb, dk: Uint8Array, file: Uint8Array): Promise<RestoreReport> {
  let plain: Uint8Array;
  try {
    plain = await unlock(dk, file, AD);
  } catch {
    throw new BadBackup("This file was not made for your account, or it is damaged");
  }
  const body = JSON.parse(dec.decode(plain)) as { version: number; rows: { table: string; row: Row }[] };
  if (body.version !== 1 || !Array.isArray(body.rows)) throw new BadBackup("This backup is from a newer version of the app");
  const known = new Set<string>(SYNCED_TABLES);
  const report: RestoreReport = { restored: 0, skipped: 0 };
  for (const { table, row } of body.rows) {
    if (!known.has(table) || typeof row["id"] !== "string") throw new BadBackup("This backup is damaged");
    if (engine.get(table, row["id"])) {
      report.skipped += 1;
      continue;
    }
    // The engine stamps its own clock; a restored row syncs like any new row.
    const fields: Row = { ...row };
    delete fields["hlc"];
    delete fields["deleted"];
    await engine.upsert(table, fields);
    report.restored += 1;
  }
  return report;
}
