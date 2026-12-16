import { MIGRATIONS } from "./schema";
import type { SqlDb } from "./types";

/** Applies the migrations not yet applied, each in one transaction. Returns the version. */
export function migrate(db: SqlDb): number {
  db.run("CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)");
  const row = db.all<{ v: number | null }>("SELECT max(version) AS v FROM schema_version")[0];
  let current = row?.v ?? 0;
  for (const m of MIGRATIONS) {
    if (m.version <= current) continue;
    db.transaction(() => {
      for (const sql of m.statements) db.run(sql);
      db.run("INSERT INTO schema_version (version) VALUES (?)", [m.version]);
    });
    current = m.version;
  }
  return current;
}
