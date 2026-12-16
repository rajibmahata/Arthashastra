import * as SQLite from "expo-sqlite";
import { sha256Hex } from "@arthashastra/core/src/crypto/index";
import { openEncrypted } from "@arthashastra/core/src/db/expo";
import type { SqlDb } from "@arthashastra/core/src/db/types";

/** Android: a SQLCipher file in app storage, keyed from the Data Key. One file per account.
 * A file written under another key (another account on this phone) is only a cache of synced data, so it is replaced. */
export async function openDeviceDb(dk: Uint8Array, owner: string): Promise<SqlDb> {
  const name = `arthashastra-${(await sha256Hex(owner)).slice(0, 16)}.db`;
  const attempt = async (): Promise<SqlDb> => openEncrypted(SQLite.openDatabaseSync(name), dk);
  try {
    return await attempt();
  } catch {
    await SQLite.deleteDatabaseAsync(name);
    return attempt();
  }
}
