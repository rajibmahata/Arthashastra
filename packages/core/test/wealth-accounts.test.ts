import { beforeEach, describe, expect, it } from "vitest";
import type { SqlDb } from "../src/db/types";
import type { SyncEngine } from "../src/sync/engine";
import { percentSplit, wealthView } from "../src/views/index";
import { FakeServer, device, newKey, txn } from "./helpers";

let db: SqlDb;
let engine: SyncEngine;

beforeEach(async () => {
  const d = await device(new FakeServer(), await newKey(), "dev-a", () => Date.parse("2026-12-10T12:00:00+05:30"));
  db = d.db;
  engine = d.engine;
});

describe("percent split", () => {
  it("always adds up to 100", () => {
    for (const values of [[1, 1, 1], [70, 20, 10], [1, 2], [333, 333, 334], [5]]) {
      expect(percentSplit(values).reduce((a, b) => a + b, 0)).toBe(100);
    }
  });
  it("gives zeros when there is nothing", () => {
    expect(percentSplit([0, 0])).toEqual([0, 0]);
    expect(percentSplit([])).toEqual([]);
  });
});

describe("wealth shows every account (CR-029)", () => {
  it("lists accounts without a balance too, after the ones with one", async () => {
    const a = await engine.upsert("accounts", { kind: "bank", institution: "HDFC Bank", last4: "1234", is_own: 1 });
    await engine.upsert("accounts", { kind: "bank", institution: "Kotak Mahindra Bank", last4: "7890", is_own: 1 });
    const c = await engine.upsert("accounts", { kind: "bank", institution: "SBI", last4: "4455", is_own: 1 });
    await engine.upsert("accounts", { kind: "card", institution: "SBI Card", last4: "1122", is_own: 1 });
    await engine.upsert("transactions", { id: "t1", ...txn({ account_id: a, occurred_at: "2026-12-05T10:00:00+05:30", source_hash: "h1" }), balance_after_paise: 1_000_000 });
    await engine.upsert("transactions", { id: "t2", ...txn({ account_id: c, occurred_at: "2026-12-06T10:00:00+05:30", source_hash: "h2" }), balance_after_paise: 4_000_000 });
    const w = wealthView(db);
    expect(w.accounts.map((x) => [x.name, x.balancePaise])).toEqual([
      ["SBI", 4_000_000],
      ["HDFC Bank", 1_000_000],
      ["Kotak Mahindra Bank", null],
    ]);
    expect(w.accounts[0]).toMatchObject({ balanceDay: "2026-12-06", last4: "4455" });
    expect(w.cashPaise).toBe(5_000_000);
    expect(w.empty).toBe(false);
  });

  it("the mix adds up to 100 and leaves out what you do not have", async () => {
    const a = await engine.upsert("accounts", { kind: "bank", institution: "HDFC Bank", last4: "1234", is_own: 1 });
    await engine.upsert("transactions", { id: "t1", ...txn({ account_id: a, occurred_at: "2026-12-05T10:00:00+05:30", source_hash: "h1" }), balance_after_paise: 3_000_000 });
    await engine.upsert("other_assets", { kind: "fd", name: "FD", value_paise: 1_000_000 });
    const w = wealthView(db);
    expect(w.mix.map((m) => [m.key, m.pct])).toEqual([
      ["cash", 75],
      ["other", 25],
    ]);
  });

  it("nothing at all is empty", () => {
    expect(wealthView(db)).toMatchObject({ empty: true, mix: [], accounts: [] });
  });
});

describe("the latest balance comes from the latest information, from any source (CR-029)", () => {
  it("compares times properly: +05:30 and Z, and a later message beats an earlier statement line", async () => {
    const a = await engine.upsert("accounts", { kind: "bank", institution: "HDFC Bank", last4: "1234", is_own: 1 });
    // a statement line (noon) with a running balance, then an SMS the same afternoon, written with a Z time
    await engine.upsert("transactions", { id: "s1", ...txn({ account_id: a, occurred_at: "2026-12-05T12:00:00+05:30", source_hash: "h1" }), balance_after_paise: 1_000_000, source: "statement" });
    await engine.upsert("transactions", { id: "m1", ...txn({ account_id: a, occurred_at: "2026-12-05T09:30:00.000Z", source_hash: "h2" }), balance_after_paise: 900_000, source: "sms" });
    expect(wealthView(db).accounts[0]?.balancePaise).toBe(900_000); // 15:00 IST is after 12:00 IST
    expect(wealthView(db).cashPaise).toBe(900_000); // the total and the rows agree
  });

  it("statement lines of one day count in order: the last line of the day gives the balance", async () => {
    const a = await engine.upsert("accounts", { kind: "bank", institution: "HDFC Bank", last4: "1234", is_own: 1 });
    await engine.upsert("transactions", { id: "s1", ...txn({ account_id: a, occurred_at: "2026-12-05T12:00:02+05:30", source_hash: "h1" }), balance_after_paise: 700_000, source: "statement" });
    await engine.upsert("transactions", { id: "s2", ...txn({ account_id: a, occurred_at: "2026-12-05T12:00:00+05:30", source_hash: "h2" }), balance_after_paise: 900_000, source: "statement" });
    await engine.upsert("transactions", { id: "s3", ...txn({ account_id: a, occurred_at: "2026-12-05T12:00:01+05:30", source_hash: "h3" }), balance_after_paise: 800_000, source: "statement" });
    expect(wealthView(db).accounts[0]?.balancePaise).toBe(700_000);
  });
});
