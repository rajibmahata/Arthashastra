import initSqlJs from "sql.js";
import { describe, expect, it } from "vitest";
import { migrate } from "../src/db/migrate";
import { isWrongKeyError, openEncrypted, sqlcipherPragma, wrapExpoSqlite, type ExpoSqliteLike } from "../src/db/expo";
import type { SqlValue } from "../src/db/types";

/** A stand-in for expo-sqlite's synchronous API on top of sql.js. */
async function fake(): Promise<ExpoSqliteLike & { log: string[] }> {
  const SQL = await initSqlJs();
  const raw = new SQL.Database();
  const log: string[] = [];
  return {
    log,
    execSync(sql) {
      log.push(sql);
      if (!sql.startsWith("PRAGMA key")) raw.exec(sql);
    },
    runSync(sql, params) {
      raw.run(sql, params as SqlValue[]);
    },
    getAllSync<T>(sql: string, params: SqlValue[] = []) {
      const s = raw.prepare(sql);
      s.bind(params);
      const out: T[] = [];
      while (s.step()) out.push(s.getAsObject() as T);
      s.free();
      return out;
    },
  };
}

describe("expo-sqlite adapter", () => {
  it("keys the database first, with a raw hex key that is not the Data Key", async () => {
    const dk = new Uint8Array(32).fill(7);
    const raw = await fake();
    await openEncrypted(raw, dk);
    expect(raw.log[0]).toMatch(/^PRAGMA key = "x'[0-9a-f]{64}'"$/);
    expect(raw.log[0]).not.toContain("07".repeat(32));
    expect(await sqlcipherPragma(dk)).toBe(raw.log[0]);
    expect(await sqlcipherPragma(new Uint8Array(32).fill(8))).not.toBe(raw.log[0]);
  });

  it("runs the schema and rolls back a failed transaction", async () => {
    const db = wrapExpoSqlite(await fake());
    migrate(db);
    expect(() =>
      db.transaction(() => {
        db.run("INSERT INTO settings (id, hlc, key, value) VALUES ('a','h','k','v')");
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(db.all("SELECT * FROM settings")).toEqual([]);
    db.transaction(() => db.transaction(() => db.run("INSERT INTO settings (id, hlc, key, value) VALUES ('b','h','k','v')")));
    expect(db.all("SELECT id FROM settings")).toEqual([{ id: "b" }]);
  });
});

describe("isWrongKeyError", () => {
  it("is true only for a file written with another key", () => {
    expect(isWrongKeyError(new Error("Calling the 'getAllSync' function has failed\n→ Caused by: Error code 26: file is not a database"))).toBe(true);
    expect(isWrongKeyError(new Error("SQLITE_NOTADB"))).toBe(true);
    expect(isWrongKeyError(new Error("failed", { cause: new Error("Error code 26: file is not a database") }))).toBe(true);
  });

  it("is false for errors that must never wipe the device database", () => {
    for (const msg of [
      "Error code 5: database is locked",
      "Error code 13: database or disk is full",
      "Error code 14: unable to open database file",
      "Access to closed resource",
      "Error code 260: something else",
    ])
      expect(isWrongKeyError(new Error(msg))).toBe(false);
    expect(isWrongKeyError(undefined)).toBe(false);
  });
});
