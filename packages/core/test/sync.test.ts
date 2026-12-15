import { describe, expect, it } from "vitest";
import { MIGRATIONS, SYNCED_TABLES, migrate, uuid7 } from "../src/db/index";
import { openSqlJs } from "../src/db/sqljs";
import { HlcClock, compareHlc, formatHlc, parseHlc } from "../src/sync/hlc";
import { httpSyncApi } from "../src/sync/http";
import { shouldApply } from "../src/sync/engine";
import { FakeServer, device, newKey, txn } from "./helpers";

const T0 = Date.UTC(2026, 11, 1);

function dump(db: Awaited<ReturnType<typeof openSqlJs>>): string {
  return JSON.stringify(SYNCED_TABLES.map((t) => db.all(`SELECT * FROM ${t} ORDER BY id`)));
}

describe("database", () => {
  it("migrates once and keeps money as integer paise", async () => {
    const db = await openSqlJs();
    expect(migrate(db)).toBe(MIGRATIONS.length);
    expect(migrate(db)).toBe(MIGRATIONS.length);
    const cols = db.all<{ name: string; type: string }>("PRAGMA table_info(transactions)");
    expect(cols.find((c) => c.name === "amount_paise")?.type).toBe("INTEGER");
    expect(() => db.run("INSERT INTO transactions (id,hlc,occurred_at,amount_paise,direction,source,source_hash) VALUES ('a','h','t',-1,'debit','sms','x')")).toThrow();
  });

  it("uuid7 sorts by time", () => {
    const a = uuid7(1000);
    const b = uuid7(2000);
    expect(a < b).toBe(true);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe("hlc", () => {
  it("is monotonic, sorts as text and moves past remote clocks", () => {
    let t = 1000;
    const c = new HlcClock("a", () => t);
    const x = c.tick();
    const y = c.tick(); // same millisecond
    t = 999; // clock went backwards
    const z = c.tick();
    expect(compareHlc(x, y)).toBe(-1);
    expect(compareHlc(y, z)).toBe(-1);
    const remote = formatHlc({ wall: 5000, counter: 3, node: "b" });
    c.receive(remote);
    expect(compareHlc(remote, c.tick())).toBe(-1);
    expect(parseHlc(remote)).toEqual({ wall: 5000, counter: 3, node: "b" });
    expect(() => parseHlc("nope")).toThrow();
  });
});

describe("merge rule", () => {
  const base = { id: "1", hlc: "000000000000010:0000:a", label_source: "ml" };
  it("later hlc wins, equal is a no-op", () => {
    expect(shouldApply("settings", base, { ...base, hlc: "000000000000011:0000:b" })).toBe(true);
    expect(shouldApply("settings", base, { ...base, hlc: "000000000000009:0000:b" })).toBe(false);
    expect(shouldApply("settings", base, base)).toBe(false);
  });
  it("a user label beats an automatic one even when older", () => {
    const user = { ...base, label_source: "user", hlc: "000000000000001:0000:b" };
    expect(shouldApply("transactions", base, user)).toBe(true);
    expect(shouldApply("transactions", user, { ...base, hlc: "000000000000099:0000:a" })).toBe(false);
  });
});

describe("two devices", () => {
  it("AC-S1: a change on the phone reaches the laptop and the server holds only ciphertext", async () => {
    const server = new FakeServer();
    const dk = await newKey();
    const phone = await device(server, dk, "phone", () => T0);
    const laptop = await device(server, dk, "laptop", () => T0 + 1000);
    const id = await phone.engine.upsert("transactions", txn({ notes: "SWIGGY BIRYANI" }));
    expect(phone.engine.pendingCount()).toBe(1);
    expect((await phone.engine.sync()).pushed).toBe(1);
    expect(phone.engine.pendingCount()).toBe(0);
    await laptop.engine.sync();
    expect(laptop.engine.get("transactions", id)?.["notes"]).toBe("SWIGGY BIRYANI");
    const needle = new TextEncoder().encode("SWIGGY");
    for (const blob of await server.stored()) {
      const text = new TextDecoder("latin1").decode(blob);
      expect(text.includes("SWIGGY")).toBe(false);
      expect(blob.length).toBeGreaterThan(needle.length);
    }
  });

  it("AC-S2: user label beats automatic label, otherwise the later hlc wins, no duplicate rows", async () => {
    const server = new FakeServer();
    const dk = await newKey();
    const a = await device(server, dk, "a", () => T0);
    const b = await device(server, dk, "b", () => T0 + 5000);
    const id = await a.engine.upsert("transactions", txn({ status: "auto" }));
    await a.engine.sync();
    await b.engine.sync();
    // offline: the user fixes it on A (older clock); a rule relabels it on B (newer clock)
    await a.engine.upsert("transactions", { id, category_id: "food", label_source: "user" });
    await b.engine.upsert("transactions", { id, category_id: "shopping", label_source: "ml" });
    await a.engine.sync();
    await b.engine.sync();
    await a.engine.sync();
    for (const d of [a, b]) {
      const row = d.engine.get("transactions", id)!;
      expect(row["category_id"]).toBe("food");
      expect(row["label_source"]).toBe("user");
    }
    // neither is a user label: the later one wins
    await a.engine.upsert("transactions", { id, label_source: "ml", category_id: "x" });
    await b.engine.upsert("transactions", { id, label_source: "ml", category_id: "y" });
    await a.engine.sync();
    await b.engine.sync();
    await a.engine.sync();
    expect(a.engine.get("transactions", id)?.["category_id"]).toBe("y");
    expect(dump(a.db)).toBe(dump(b.db));
    expect(a.db.all("SELECT id FROM transactions")).toHaveLength(1);
  });

  it("AC-S3: a delete on one device removes the row on the other", async () => {
    const server = new FakeServer();
    const dk = await newKey();
    const a = await device(server, dk, "a", () => T0);
    const b = await device(server, dk, "b", () => T0 + 10);
    const id = await a.engine.upsert("transactions", txn());
    await a.engine.sync();
    await b.engine.sync();
    expect(b.engine.get("transactions", id)?.["deleted"]).toBe(0);
    await b.engine.remove("transactions", id);
    await b.engine.sync();
    await a.engine.sync();
    expect(a.engine.get("transactions", id)?.["deleted"]).toBe(1);
    // an older edit cannot bring it back
    expect(shouldApply("transactions", a.engine.get("transactions", id), { id, hlc: "000000000000001:0000:z" })).toBe(false);
  });

  it("AC-S4: a new device restores from the snapshot plus later records, row by row", async () => {
    const server = new FakeServer();
    const dk = await newKey();
    const a = await device(server, dk, "a", () => T0, { snapshotEvery: 5, batchSize: 4 });
    for (let i = 0; i < 12; i++) await a.engine.upsert("transactions", txn({ amount_paise: 100 + i }));
    const gone = await a.engine.upsert("transactions", txn());
    await a.engine.remove("transactions", gone);
    await a.engine.sync();
    await a.engine.sync(); // second round: pull has caught up, so the snapshot is due
    expect(server.snapshot).not.toBeNull();
    const kept = server.records.length;
    await a.engine.upsert("transactions", txn({ amount_paise: 777 }));
    await a.engine.sync();
    expect(server.records.length).toBe(kept + 1);
    const c = await device(server, dk, "c", () => T0 + 99);
    await c.engine.sync();
    expect(dump(c.db)).toBe(dump(a.db));
    expect(c.db.all("SELECT 1 FROM transactions")).toHaveLength(14);
  });

  it("a push whose reply was lost is retried with the same key and stores nothing twice", async () => {
    const server = new FakeServer();
    const dk = await newKey();
    const a = await device(server, dk, "a", () => T0);
    await a.engine.upsert("transactions", txn());
    await a.engine.upsert("transactions", txn());
    server.dropNextReply = true;
    await expect(a.engine.sync()).rejects.toThrow("connection lost");
    expect(a.engine.pendingCount()).toBe(2);
    await a.engine.sync();
    expect(a.engine.pendingCount()).toBe(0);
    expect(server.records).toHaveLength(2);
  });

  it("refuses a record the server attributes to another device or that was altered", async () => {
    const server = new FakeServer();
    const dk = await newKey();
    const a = await device(server, dk, "a", () => T0);
    const b = await device(server, dk, "b", () => T0);
    await a.engine.upsert("transactions", txn());
    await a.engine.sync();
    server.records[0]!.deviceId = "b";
    await expect(b.engine.sync()).rejects.toThrow();
    server.records[0]!.deviceId = "a";
    const other = await device(server, await newKey(), "c", () => T0);
    await expect(other.engine.sync()).rejects.toThrow();
    expect(b.db.all("SELECT 1 FROM transactions")).toHaveLength(0);
  });

  it("rejects unknown tables and columns", async () => {
    const server = new FakeServer();
    const a = await device(server, await newKey(), "a", () => T0);
    await expect(a.engine.upsert("users", { x: 1 })).rejects.toThrow("not a synced table");
    await expect(a.engine.upsert("transactions", { "id; DROP TABLE accounts": 1 })).rejects.toThrow("unknown column");
    expect(a.engine.pendingCount()).toBe(0);
  });
});

describe("http client", () => {
  it("speaks the /sync API", async () => {
    const calls: { url: string; method: string; body?: string; auth?: string }[] = [];
    const fake = async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
      const entry: { url: string; method: string; body?: string; auth?: string } = { url, method: init.method };
      if (init.body !== undefined) entry.body = init.body;
      if (init.headers["Authorization"] !== undefined) entry.auth = init.headers["Authorization"];
      calls.push(entry);
      if (url.endsWith("/snapshot") && init.method === "GET") return { ok: false, status: 404, json: async () => ({}) };
      if (init.method === "PUT") return { ok: true, status: 204, json: async () => ({}) };
      if (url.includes("/pull"))
        return { ok: true, status: 200, json: async () => ({ records: [{ seq: 3, device_id: "d", ciphertext: "c" }], next_seq: 3, has_more: false, snapshot_upto: null }) };
      return { ok: true, status: 200, json: async () => ({ seqs: [1], replayed: false }) };
    };
    const api = httpSyncApi(fake, "https://x", async () => "tok");
    expect(await api.push({ deviceId: "d", idempotencyKey: "k", records: ["r"] })).toEqual({ seqs: [1], replayed: false });
    expect(JSON.parse(calls[0]!.body!)).toEqual({ device_id: "d", idempotency_key: "k", records: ["r"] });
    expect(calls[0]!.auth).toBe("Bearer tok");
    expect((await api.pull(2, 10)).records[0]).toEqual({ seq: 3, deviceId: "d", ciphertext: "c" });
    expect(calls[1]!.url).toBe("https://x/api/v1/sync/pull?since=2&limit=10");
    expect(await api.getSnapshot()).toBeNull();
    await api.putSnapshot(3, "s");
    expect(JSON.parse(calls[3]!.body!)).toEqual({ upto_seq: 3, ciphertext: "s" });
  });
});
