// Device database (docs/03 part A). Money is integer paise. Every synced row has id, hlc and
// deleted (tombstone). Flags are 0/1 integers, JSON columns are TEXT.
const base = "id TEXT PRIMARY KEY, hlc TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0";

export interface Migration {
  version: number;
  statements: string[];
}

const v1: string[] = [
  `CREATE TABLE accounts (${base}, kind TEXT NOT NULL, institution TEXT NOT NULL, last4 TEXT, display_name TEXT, is_own INTEGER NOT NULL DEFAULT 1)`,
  `CREATE TABLE payment_ids (${base}, account_id TEXT NOT NULL, kind TEXT NOT NULL, value TEXT NOT NULL)`,
  `CREATE TABLE counterparties (${base}, kind TEXT NOT NULL, name TEXT NOT NULL, normalized TEXT NOT NULL, alias TEXT)`,
  `CREATE TABLE categories (${base}, parent_id TEXT, level INTEGER NOT NULL, name TEXT NOT NULL, flow_type TEXT, is_system INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE rules (${base}, priority INTEGER NOT NULL, layer TEXT NOT NULL, conditions TEXT NOT NULL, action TEXT NOT NULL, created_by TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1)`,
  `CREATE TABLE recurring_series (${base}, counterparty_id TEXT, kind TEXT NOT NULL, interval TEXT NOT NULL, amount_typical_paise INTEGER, tolerance_pct INTEGER, day_of_period INTEGER, next_due_on TEXT, last_seen_on TEXT, active INTEGER NOT NULL DEFAULT 1)`,
  `CREATE TABLE transactions (${base}, account_id TEXT, occurred_at TEXT NOT NULL, amount_paise INTEGER NOT NULL CHECK (amount_paise >= 0), direction TEXT NOT NULL CHECK (direction IN ('debit','credit')), mode TEXT, counterparty_id TEXT, ref_no TEXT, balance_after_paise INTEGER, flow_type TEXT, category_id TEXT, subcategory_id TEXT, confidence REAL, rule_id TEXT, label_source TEXT, status TEXT NOT NULL DEFAULT 'auto', recurring_id TEXT, source TEXT NOT NULL, source_hash TEXT NOT NULL, notes TEXT)`,
  `CREATE INDEX ix_transactions_source_hash ON transactions(source_hash)`,
  `CREATE INDEX ix_transactions_occurred ON transactions(occurred_at)`,
  `CREATE TABLE transaction_sources (${base}, transaction_id TEXT NOT NULL, source TEXT NOT NULL, source_hash TEXT NOT NULL)`,
  `CREATE TABLE ml_models (${base}, version TEXT NOT NULL, weights TEXT NOT NULL, trained_at TEXT NOT NULL, eval_accuracy REAL)`,
  `CREATE TABLE loans (${base}, account_id TEXT, lender TEXT NOT NULL, principal_paise INTEGER, emi_paise INTEGER, start_on TEXT, end_on TEXT)`,
  `CREATE TABLE instruments (${base}, isin TEXT, amfi_code TEXT, name TEXT NOT NULL, kind TEXT NOT NULL)`,
  `CREATE TABLE holdings (${base}, instrument_id TEXT NOT NULL, folio TEXT, units TEXT, value_paise INTEGER, nav TEXT, as_of TEXT, source TEXT)`,
  `CREATE TABLE investment_txns (${base}, instrument_id TEXT NOT NULL, date TEXT NOT NULL, kind TEXT NOT NULL, units TEXT, amount_paise INTEGER, matched_transaction_id TEXT)`,
  `CREATE TABLE other_assets (${base}, kind TEXT NOT NULL, name TEXT NOT NULL, value_paise INTEGER, maturity_on TEXT, premium_due_on TEXT)`,
  `CREATE TABLE alerts (${base}, kind TEXT NOT NULL, ref_table TEXT, ref_id TEXT, due_at TEXT, payload TEXT, status TEXT NOT NULL DEFAULT 'pending', notified_at TEXT)`,
  `CREATE TABLE chat_messages (${base}, session_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, tool_calls TEXT)`,
  `CREATE TABLE settings (${base}, key TEXT NOT NULL, value TEXT NOT NULL)`,
  `CREATE INDEX ix_settings_key ON settings(key)`,
  `CREATE TABLE local_audit (${base}, action TEXT NOT NULL, entity TEXT, entity_id TEXT, detail TEXT, at TEXT NOT NULL)`,
  // Device only, never synced.
  `CREATE TABLE sync_state (id INTEGER PRIMARY KEY CHECK (id = 1), last_pulled_seq INTEGER NOT NULL DEFAULT 0, last_snapshot_seq INTEGER NOT NULL DEFAULT 0, records_since_snapshot INTEGER NOT NULL DEFAULT 0, last_snapshot_at TEXT, hlc TEXT, batch_key TEXT, batch_last_outbox INTEGER)`,
  `INSERT INTO sync_state (id) VALUES (1)`,
  `CREATE TABLE sync_outbox (seq INTEGER PRIMARY KEY AUTOINCREMENT, ciphertext TEXT NOT NULL, created_at TEXT NOT NULL)`,
];

// v2 (M4): short codes of a transaction, and the device-only log of SMS that parsed to nothing.
// sms_log is never synced: a failed bank SMS stays on this device, inside the encrypted
// database, until a template update parses it or it is purged.
const v2: string[] = [
  `ALTER TABLE transactions ADD COLUMN codes TEXT`,
  `CREATE TABLE sms_log (source_hash TEXT PRIMARY KEY, status TEXT NOT NULL CHECK (status IN ('failed','ignored')), reason TEXT NOT NULL, sender TEXT, body TEXT, received_at TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 1)`,
  `CREATE INDEX ix_transaction_sources_hash ON transaction_sources(source_hash)`,
];

// v3 (M6): the permanent key of a system category (the id is cat:<key> on every device).
const v3: string[] = [`ALTER TABLE categories ADD COLUMN key TEXT`];

// v4 (CR-025): the other leg of a move between two own accounts. "-" means the owner said it is not an own move.
const v4: string[] = [`ALTER TABLE transactions ADD COLUMN paired_with TEXT`];

// v5 (CR-025 step 2): accounts found from messages wait for the owner to keep or delete them. A deleted one is
// remembered here (bank name, last 4, kind: never a full number) so the next message does not bring it back.
const v5: string[] = [
  `ALTER TABLE accounts ADD COLUMN source TEXT`,
  `ALTER TABLE accounts ADD COLUMN needs_review INTEGER NOT NULL DEFAULT 0`,
  `CREATE TABLE ignored_accounts (${base}, institution TEXT NOT NULL, last4 TEXT NOT NULL, kind TEXT NOT NULL)`,
];

// v6 (CR-039): the bank message behind a transaction, so the owner can check where a payment came from.
// Device-only like sms_log, never synced: the text stays on the phone that read it, inside the encrypted
// database, with long account or card numbers masked to the last 4 digits. device_flags holds one-off
// markers of this device (here: the inbox was read again once to fill sms_source for older payments).
const v6: string[] = [
  `CREATE TABLE sms_source (source_hash TEXT PRIMARY KEY, sender TEXT NOT NULL, body TEXT NOT NULL, received_at TEXT NOT NULL)`,
  `CREATE TABLE device_flags (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
];

// v7 (CR-053): the record a duplicate copies. A duplicate is kept but excluded, so one payment counts once and the
// message it came from stays known (re-reading it does not bring it back).
const v7: string[] = [`ALTER TABLE transactions ADD COLUMN duplicate_of TEXT`];

export const MIGRATIONS: Migration[] = [
  { version: 1, statements: v1 },
  { version: 2, statements: v2 },
  { version: 3, statements: v3 },
  { version: 4, statements: v4 },
  { version: 5, statements: v5 },
  { version: 6, statements: v6 },
  { version: 7, statements: v7 },
];

/** Tables whose rows travel in change records. sync_state and sync_outbox never do. */
export const SYNCED_TABLES = [
  "accounts", "ignored_accounts", "payment_ids", "counterparties", "categories", "rules", "recurring_series",
  "transactions", "transaction_sources", "ml_models", "loans", "instruments", "holdings",
  "investment_txns", "other_assets", "alerts", "chat_messages", "settings", "local_audit",
] as const;
export type SyncedTable = (typeof SYNCED_TABLES)[number];

export function isSyncedTable(name: string): name is SyncedTable {
  return (SYNCED_TABLES as readonly string[]).includes(name);
}
