import type { SqlDb } from "@arthashastra/core/src/db/types";
import { openSqlJs } from "@arthashastra/core/src/db/sqljs";
import wasmUrl from "sql.js/dist/sql-wasm-browser.wasm";

/** Web: the database lives in memory for the session; the copy that lasts is the encrypted sync data on the server. */
export async function openDeviceDb(): Promise<SqlDb> {
  return openSqlJs(() => wasmUrl as string);
}

/** Nothing to remove: the web database was never on disk. */
export async function wipeDeviceDb(): Promise<void> {}
