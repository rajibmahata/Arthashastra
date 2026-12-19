// expo-sqlite (SQLCipher) adapter. Written against a small structural type so the core package does not
// depend on expo-sqlite and the logic can be tested with a stand-in.
import { subKey } from "../crypto/index";
import type { Row, SqlDb, SqlValue } from "./types";

export interface ExpoSqliteLike {
  execSync(sql: string): void;
  runSync(sql: string, params: SqlValue[]): unknown;
  getAllSync<T>(sql: string, params: SqlValue[]): T[];
}

/** The SQLCipher key for the device database: a sub key of the Data Key, as a raw hex key (no password hashing). */
export async function sqlcipherPragma(dk: Uint8Array): Promise<string> {
  const key = await subKey(dk, "device-db");
  return `PRAGMA key = "x'${Array.from(key, (b) => b.toString(16).padStart(2, "0")).join("")}'"`;
}

export function wrapExpoSqlite(raw: ExpoSqliteLike): SqlDb {
  let depth = 0;
  return {
    run(sql, params = []) {
      raw.runSync(sql, params as SqlValue[]);
    },
    all<T extends Row = Row>(sql: string, params: readonly SqlValue[] = []): T[] {
      return raw.getAllSync<T>(sql, params as SqlValue[]);
    },
    transaction<T>(fn: () => T): T {
      if (depth > 0) return fn();
      raw.execSync("BEGIN");
      depth++;
      try {
        const result = fn();
        raw.execSync("COMMIT");
        return result;
      } catch (e) {
        raw.execSync("ROLLBACK");
        throw e;
      } finally {
        depth--;
      }
    },
  };
}

/** Key the database first (SQLCipher needs the key before anything else), prove the key is right, then switch foreign keys on.
 * Throws when the file was written with another key. */
export async function openEncrypted(raw: ExpoSqliteLike, dk: Uint8Array): Promise<SqlDb> {
  raw.execSync(await sqlcipherPragma(dk));
  raw.getAllSync("SELECT count(*) AS n FROM sqlite_master", []);
  raw.execSync("PRAGMA foreign_keys = ON");
  return wrapExpoSqlite(raw);
}

/** True only when SQLCipher says the file was written with another key (SQLITE_NOTADB, error 26).
 * Anything else (a busy or locked file, low storage, a closed handle) must not be read as a wrong key:
 * the caller deletes the file on a wrong key, and the device-only tables (message text, flags) cannot be synced back. */
export function isWrongKeyError(e: unknown): boolean {
  const text = e instanceof Error ? `${e.message} ${String((e as { cause?: unknown }).cause ?? "")}` : String(e);
  return /file is not a database|SQLITE_NOTADB|\b(error )?code 26\b/i.test(text);
}
