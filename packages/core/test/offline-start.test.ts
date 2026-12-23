import { describe, expect, it } from "vitest";
import { migrate } from "../src/db/index";
import { openSqlJs } from "../src/db/sqljs";
import { LOCAL_ID, SyncEngine } from "../src/sync/engine";
import { FakeServer, USER, device, newKey, txn } from "./helpers";

const NOW = Date.UTC(2026, 11, 10);
const now = (): number => NOW;

/** An app opened with no network: it does not know its user id or device id yet. */
async function offlineDevice(server: FakeServer, dk: Uint8Array) {
  const db = await openSqlJs();
  migrate(db);
  const engine = new SyncEngine({ db, dk, userId: LOCAL_ID, deviceId: LOCAL_ID, api: server.api(), now });
  return { db, engine };
}

describe("changes made before the app ever connected", () => {
  it("are sealed again under the real ids, so another device can open them", async () => {
    const server = new FakeServer();
    const dk = await newKey();
    const a = await offlineDevice(server, dk);
    await a.engine.upsert("transactions", { id: "t1", ...txn({ amount_paise: 12300 }) });
    await expect(a.engine.sync()).rejects.toThrow("not connected");
    expect(server.records).toHaveLength(0);

    await a.engine.connect({ userId: USER, deviceId: "dev-a", api: server.api() });
    await a.engine.upsert("transactions", { id: "t2", ...txn({ amount_paise: 45600 }) });
    expect((await a.engine.sync()).pushed).toBe(2);

    const b = await device(server, dk, "dev-b", now);
    await b.engine.sync();
    expect(b.engine.get("transactions", "t1")!["amount_paise"]).toBe(12300);
    expect(b.engine.get("transactions", "t2")!["amount_paise"]).toBe(45600);
  });

  it("an old record already sent under the placeholder ids does not stop another device", async () => {
    const server = new FakeServer();
    const dk = await newKey();
    const a = await offlineDevice(server, dk);
    await a.engine.upsert("transactions", { id: "old", ...txn() });
    const sealed = a.db.all<{ ciphertext: string }>("SELECT ciphertext FROM sync_outbox")[0]!.ciphertext;
    await server.api().push({ deviceId: "dev-a", idempotencyKey: "k-old", records: [sealed] });

    const b = await device(server, dk, "dev-b", now);
    await b.engine.sync();
    expect(b.engine.get("transactions", "old")).toBeTruthy();
  });

  it("a record that was moved to another device id is still refused", async () => {
    const server = new FakeServer();
    const dk = await newKey();
    const a = await device(server, dk, "dev-a", now);
    await a.engine.upsert("transactions", { id: "x", ...txn() });
    await a.engine.sync();
    server.records[0]!.deviceId = "dev-z";
    const b = await device(server, dk, "dev-b", now);
    await expect(b.engine.sync()).rejects.toThrow();
  });

  it("a device that was removed and signed in again sends what was waiting under its old id", async () => {
    const server = new FakeServer();
    const dk = await newKey();
    const a = await device(server, dk, "dev-old", now);
    await a.engine.upsert("transactions", { id: "w", ...txn({ amount_paise: 7700 }) });
    await a.engine.connect({ userId: USER, deviceId: "dev-new", api: server.api(), former: ["dev-old"] });
    expect((await a.engine.sync()).pushed).toBe(1);
    const b = await device(server, dk, "dev-b", now);
    await b.engine.sync();
    expect(b.engine.get("transactions", "w")!["amount_paise"]).toBe(7700);
  });
});
