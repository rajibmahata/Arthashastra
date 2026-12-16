// sql.js (WebAssembly SQLite) adapter: PWA in-memory database and the test database.
import initSqlJs from "sql.js";
import type { Row, SqlDb, SqlValue } from "./types";

export async function openSqlJs(locateFile?: (file: string) => string): Promise<SqlDb> {
  const SQL = await initSqlJs(locateFile ? { locateFile } : {});
  const raw = new SQL.Database();
  raw.run("PRAGMA foreign_keys = ON");
  let depth = 0;
  const db: SqlDb = {
    run(sql, params = []) {
      raw.run(sql, params as SqlValue[]);
    },
    all<T extends Row = Row>(sql: string, params: readonly SqlValue[] = []): T[] {
      const stmt = raw.prepare(sql);
      try {
        stmt.bind(params as SqlValue[]);
        const out: T[] = [];
        while (stmt.step()) out.push(stmt.getAsObject() as T);
        return out;
      } finally {
        stmt.free();
      }
    },
    transaction<T>(fn: () => T): T {
      if (depth > 0) return fn(); // nested: the outer transaction decides
      raw.run("BEGIN");
      depth++;
      try {
        const result = fn();
        raw.run("COMMIT");
        return result;
      } catch (e) {
        raw.run("ROLLBACK");
        throw e;
      } finally {
        depth--;
      }
    },
  };
  return db;
}
