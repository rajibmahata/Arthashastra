// One small synchronous interface over SQLite. expo-sqlite (SQLCipher) and sql.js implement it,
// so the schema, migrations and sync engine are written once.
export type SqlValue = string | number | null | Uint8Array;
export type Row = Record<string, SqlValue>;

export interface SqlDb {
  run(sql: string, params?: readonly SqlValue[]): void;
  all<T extends Row = Row>(sql: string, params?: readonly SqlValue[]): T[];
  /** Runs fn in one transaction; rolls back when fn throws. */
  transaction<T>(fn: () => T): T;
}
