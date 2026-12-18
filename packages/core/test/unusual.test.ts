import { beforeEach, describe, expect, it } from "vitest";
import type { SqlDb } from "../src/db/types";
import type { SyncEngine } from "../src/sync/engine";
import { findUnusual, markFine } from "../src/agents/unusual";
import { FakeServer, device, newKey, txn } from "./helpers";

const NOW = Date.parse("2026-12-10T12:00:00+05:30");
let db: SqlDb;
let engine: SyncEngine;
let n = 0;
const cp: Record<string, string> = {};

async function payee(name: string): Promise<string> {
  cp[name] ??= await engine.upsert("counterparties", { kind: "merchant", name, normalized: name });
  return cp[name]!;
}
async function pay(name: string, rupees: number, at: string, over: Record<string, string | number | null> = {}): Promise<string> {
  n += 1;
  return engine.upsert("transactions", { id: `t${n}`, ...txn({ occurred_at: at, amount_paise: rupees * 100, source_hash: `h${n}`, counterparty_id: await payee(name) }), flow_type: "spending", ...over });
}
/** Ten ordinary payments over October and November, so there is a history. */
async function history(): Promise<void> {
  for (let i = 0; i < 6; i++) await pay("SWIGGY", 300 + i * 20, `2026-11-${String(2 + i * 3).padStart(2, "0")}T20:00:00+05:30`);
  for (let i = 0; i < 6; i++) await pay("DMART", 1800 + i * 50, `2026-11-${String(3 + i * 3).padStart(2, "0")}T11:00:00+05:30`);
}

beforeEach(async () => {
  n = 0;
  for (const k of Object.keys(cp)) delete cp[k];
  const d = await device(new FakeServer(), await newKey(), "dev-a", () => NOW);
  db = d.db;
  engine = d.engine;
  await history();
});

describe("unusual payments", () => {
  it("nothing unusual in an ordinary week", async () => {
    await pay("SWIGGY", 340, "2026-12-08T20:00:00+05:30");
    expect(findUnusual(db, NOW)).toEqual([]);
  });

  it("a payee that suddenly costs ten times the usual is a spike, with the reason in words", async () => {
    const id = await pay("SWIGGY", 3800, "2026-12-09T21:00:00+05:30");
    const [item] = findUnusual(db, NOW);
    expect(item).toMatchObject({ id, payee: "SWIGGY", amountPaise: 380_000 });
    expect(item!.reasons[0]).toMatchObject({ kind: "spike" });
    expect(item!.reasons[0]!.text).toMatch(/usually pay this payee about Rs 3\d\d\. This one was Rs 3,800/);
    expect(item!.reasons[0]!.text).not.toMatch(/'/);
  });

  it("a small rise is not a spike, and under 500 rupees never is", async () => {
    await pay("SWIGGY", 560, "2026-12-09T21:00:00+05:30");
    await pay("SWIGGY", 480, "2026-12-09T22:00:00+05:30");
    expect(findUnusual(db, NOW)).toEqual([]);
    for (let i = 0; i < 4; i++) await pay("CHAI STALL", 10, `2026-11-${10 + i}T09:00:00+05:30`);
    await pay("CHAI STALL", 450, "2026-12-09T09:00:00+05:30"); // 45 times the usual, but under Rs 500
    expect(findUnusual(db, NOW)).toEqual([]);
  });

  it("a large first payment to a new payee is flagged, a small one is not", async () => {
    await pay("NEW SHOP", 900, "2026-12-09T15:00:00+05:30");
    expect(findUnusual(db, NOW)).toEqual([]);
    const id = await pay("UNKNOWN TRADERS", 25000, "2026-12-09T15:30:00+05:30");
    const [item] = findUnusual(db, NOW);
    expect(item).toMatchObject({ id });
    expect(item!.reasons.map((r) => r.kind)).toEqual(["new_payee"]);
  });

  it("the same amount to the same payee twice within minutes is a duplicate", async () => {
    await pay("DMART", 1850, "2026-12-09T11:00:00+05:30");
    const id = await pay("DMART", 1850, "2026-12-09T11:06:00+05:30");
    const [item] = findUnusual(db, NOW);
    expect(item).toMatchObject({ id });
    expect(item!.reasons[0]!.text).toBe("The same amount to the same payee 6 minutes earlier");
  });

  it("an autopay of the same amount is not a duplicate", async () => {
    await pay("DMART", 1850, "2026-12-09T11:00:00+05:30", { mode: "nach" });
    await pay("DMART", 1850, "2026-12-09T11:06:00+05:30", { mode: "nach" });
    expect(findUnusual(db, NOW)).toEqual([]);
  });

  it("three tiny debits within 15 minutes are a burst", async () => {
    await pay("SHOPX1", 12, "2026-12-09T03:00:00+05:30");
    await pay("SHOPX2", 45, "2026-12-09T03:02:00+05:30");
    expect(findUnusual(db, NOW)).toEqual([]);
    const id = await pay("SHOPX3", 80, "2026-12-09T03:05:00+05:30");
    expect(findUnusual(db, NOW)[0]).toMatchObject({ id, reasons: [{ kind: "burst", text: "3 tiny payments within 15 minutes" }] });
  });

  it("night adds to another signal and is never shown alone", async () => {
    await pay("MIDNIGHT STORE", 4000, "2026-12-09T02:00:00+05:30"); // new payee 4000 is under the new payee floor
    expect(findUnusual(db, NOW)).toEqual([]);
    await pay("OTHER NIGHT TRADERS", 12000, "2026-12-09T03:00:00+05:30");
    const [item] = findUnusual(db, NOW);
    expect(item!.reasons.map((r) => r.kind)).toEqual(["new_payee", "night"]);
  });

  it("own moves, credits and old payments are never looked at", async () => {
    await pay("SWIGGY", 5000, "2026-12-09T21:00:00+05:30", { flow_type: "own_move" });
    await pay("SWIGGY", 5000, "2026-12-09T21:30:00+05:30", { direction: "credit" });
    await pay("SWIGGY", 5000, "2026-11-20T21:00:00+05:30"); // more than a week ago
    expect(findUnusual(db, NOW)).toEqual([]);
  });

  it("This is fine is remembered", async () => {
    const id = await pay("SWIGGY", 3800, "2026-12-09T21:00:00+05:30");
    expect(findUnusual(db, NOW)).toHaveLength(1);
    await markFine({ db, engine }, id);
    expect(findUnusual(db, NOW)).toEqual([]);
    expect(db.all("SELECT 1 FROM settings WHERE deleted = 0 AND key = 'unusual.fine'")).toHaveLength(1);
  });

  it("shows the strongest first and at most five", async () => {
    for (let i = 0; i < 7; i++) await pay(`TRADER ${i}`, 20000 + i * 1000, "2026-12-09T15:00:00+05:30");
    const found = findUnusual(db, NOW);
    expect(found).toHaveLength(5);
    expect(found.map((f) => f.score)).toEqual([...found.map((f) => f.score)].sort((a, b) => b - a));
  });
});
