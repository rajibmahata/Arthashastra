import * as SQLite from "expo-sqlite";
import { sha256Hex } from "@arthashastra/core/src/crypto/index";
import { isWrongKeyError, openEncrypted } from "@arthashastra/core/src/db/expo";
import type { SqlDb } from "@arthashastra/core/src/db/types";

const fileFor = async (owner: string): Promise<string> => `arthashastra-${(await sha256Hex(owner)).slice(0, 16)}.db`;
const handles: { name: string; raw: SQLite.SQLiteDatabase }[] = [];

/** Account deleted: remove the database file too, not only the key that opens it. */
export async function wipeDeviceDb(owner: string): Promise<void> {
  const name = await fileFor(owner);
  for (const h of handles.splice(0)) {
    try {
      h.raw.closeSync();
    } catch {
      // already closed
    }
  }
  await SQLite.deleteDatabaseAsync(name);
}

/** Android: a SQLCipher file in app storage, keyed from the Data Key. One file per account.
 * A file written under another key (another account on this phone) is only a cache of synced data, so it is replaced.
 * Only that case deletes the file: any other error (locked by the background task, disk full) is thrown, because the
 * device-only tables (message text, sms_log, device flags) are not synced and would be lost for good. */
export async function openDeviceDb(dk: Uint8Array, owner: string): Promise<SqlDb> {
  const name = await fileFor(owner);
  let raw: SQLite.SQLiteDatabase | null = null;
  const attempt = async (): Promise<SqlDb> => {
    raw = SQLite.openDatabaseSync(name);
    handles.push({ name, raw });
    return openEncrypted(raw, dk);
  };
  try {
    return await attempt();
  } catch (e) {
    if (!isWrongKeyError(e)) throw e;
    try {
      (raw as SQLite.SQLiteDatabase | null)?.closeSync();
    } catch {
      // already closed
    }
    await SQLite.deleteDatabaseAsync(name);
    return attempt();
  }
}
