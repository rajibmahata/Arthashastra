import { beforeAll, describe, expect, it } from "vitest";
import { BadBackup, csvCell, exportBackup, importBackup, parseRecoveryResult, rupees, transactionsCsv } from "../src/account/index";
import { seedDemo } from "../src/views/index";
import { activityList } from "../src/views/index";
import { FakeServer, device, newKey } from "./helpers";

const NOW = Date.parse("2026-12-16T09:00:00+05:30");

describe("csv", () => {
  it("writes paise as rupees without floats", () => {
    expect(rupees(124050)).toBe("1240.50");
    expect(rupees(5)).toBe("0.05");
    expect(rupees(12_000_000)).toBe("120000.00");
  });
  it("stops spreadsheet formulas and quotes commas", () => {
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell("-5")).toBe("'-5");
    expect(csvCell("Shah, Sons")).toBe('"Shah, Sons"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
  });
});

describe("export and backup (AC16.1)", () => {
  let a: Awaited<ReturnType<typeof device>>;
  let dk: Uint8Array;
  beforeAll(async () => {
    dk = await newKey();
    a = await device(new FakeServer(), dk, "dev-a", () => NOW);
    await seedDemo(a, { now: NOW });
  });

  it("CSV has one line per transaction and no full account number", () => {
    const csv = transactionsCsv(a.db);
    const lines = csv.trim().split("\r\n");
    expect(lines[0]).toBe("Date,Time,Account,Payee,Category,Flow,Direction,Amount (INR),Mode,Status,Notes");
    expect(lines.length - 1).toBe(activityList(a.db, { limit: 10_000 }).length);
    expect(csv).toContain("xx1234");
    expect(csv).toContain("2026-12-01,10:00,xx1234,Salary credit,Salary,income,credit,120000.00");
  });

  it("a backup restores on a fresh device and a second import changes nothing", async () => {
    const file = await exportBackup(a.db, dk);
    expect(new TextDecoder("latin1").decode(file)).not.toContain("Aarav"); // sealed
    const b = await device(new FakeServer(), dk, "dev-b", () => NOW);
    const first = await importBackup(b.engine, b.db, dk, file);
    expect(first.restored).toBeGreaterThan(100);
    const mine = (db: typeof a.db) => activityList(db, { limit: 10_000 }).map((t) => [t.id, t.payee, t.amountPaise]);
    expect(mine(b.db)).toEqual(mine(a.db));
    const again = await importBackup(b.engine, b.db, dk, file);
    expect(again.restored).toBe(0);
    expect(again.skipped).toBe(first.restored);
  });

  it("a backup made with another key, or a damaged file, is refused", async () => {
    const file = await exportBackup(a.db, dk);
    const b = await device(new FakeServer(), await newKey(), "dev-c", () => NOW);
    await expect(importBackup(b.engine, b.db, await newKey(), file)).rejects.toBeInstanceOf(BadBackup);
    await expect(importBackup(a.engine, a.db, dk, file.slice(0, 40))).rejects.toBeInstanceOf(BadBackup);
  });

  it("restore never overwrites a newer local row", async () => {
    const file = await exportBackup(a.db, dk);
    const id = activityList(a.db, { limit: 1 })[0]!.id;
    await a.engine.upsert("transactions", { id, notes: "kept" });
    await importBackup(a.engine, a.db, dk, file);
    expect(a.engine.get("transactions", id)?.["notes"]).toBe("kept");
  });
});

describe("recovery tool output", () => {
  const good = { kdf_salt: "AAAA", kdf_params: { opslimit: 3, memlimit: 1 }, auth_key: "BBBB", dk_by_password: "CCCC" };
  it("accepts what the tool prints", () => {
    expect(parseRecoveryResult(JSON.stringify(good))).toEqual(good);
  });
  it("refuses anything else before it is sent", () => {
    expect(() => parseRecoveryResult("nope")).toThrow();
    expect(() => parseRecoveryResult(JSON.stringify({ ...good, auth_key: 5 }))).toThrow();
    expect(() => parseRecoveryResult(JSON.stringify({ kdf_salt: "x" }))).toThrow();
  });
});
