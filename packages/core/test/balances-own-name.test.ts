import { beforeEach, describe, expect, it } from "vitest";
import {
  accountBalance,
  clearAccountBalance,
  ensureCategories,
  isOwnName,
  labelOwnNameMoves,
  lastBalance,
  ownNameProblem,
  ownNames,
  pairOwnMoves,
  recordParsed,
  rupeesToPaise,
  setAccountBalance,
  setOwnNames,
  unpairOwnMove,
} from "../src/agents/index";
import type { ParsedTxn } from "../src/agents/process-api";
import type { SqlDb } from "../src/db/types";
import type { SyncEngine } from "../src/sync/engine";
import { accountList } from "../src/views/index";
import { FakeServer, device, newKey } from "./helpers";

const START = Date.parse("2026-12-10T10:00:00+05:30");
let db: SqlDb;
let engine: SyncEngine;
let account: string;
let n = 0;

function parsed(over: Partial<ParsedTxn> = {}): ParsedTxn {
  return {
    amount_paise: 25000,
    direction: "debit",
    mode: "upi",
    account_last4: "9643",
    account_kind: "bank",
    counterparty_raw: "SWIGGY",
    ref_no: null,
    balance_after_paise: null,
    occurred_at: "2026-12-10T10:00:00+05:30",
    codes: [],
    ...over,
  };
}
const record = async (p: ParsedTxn): Promise<string> =>
  (await recordParsed({ db, engine }, p, { source: "sms", sourceHash: `h${(n += 1)}`, header: "HDFCBK" })).id;

beforeEach(async () => {
  n = 0;
  const d = await device(new FakeServer(), await newKey(), "dev-a", () => START);
  db = d.db;
  engine = d.engine;
  await ensureCategories({ db, engine });
  account = await engine.upsert("accounts", { kind: "bank", institution: "HDFC Bank", last4: "9643", is_own: 1 });
});

describe("account balance (CR-045)", () => {
  it("is unknown until a message or you give one", () => {
    expect(accountBalance(db, account)).toMatchObject({ balancePaise: null, basis: null });
  });

  it("starts from the latest bank balance and moves with the payments after it", async () => {
    await record(parsed({ amount_paise: 220000, direction: "credit", balance_after_paise: 220002, occurred_at: "2026-12-10T09:00:00+05:30" }));
    await record(parsed({ amount_paise: 25000, occurred_at: "2026-12-10T11:00:00+05:30" }));
    await record(parsed({ amount_paise: 10000, direction: "credit", occurred_at: "2026-12-10T12:00:00+05:30", counterparty_raw: "RAMESH" }));
    expect(accountBalance(db, account)).toMatchObject({ balancePaise: 220002 - 25000 + 10000, basis: "bank", since: 2 });
    expect(lastBalance(db, account)).toBe(205002);
    expect(accountList(db)[0]).toMatchObject({ balancePaise: 205002, balanceBasis: "bank", balanceSince: 2, balanceDay: "2026-12-10" });
  });

  it("a balance you set wins over an older bank one, and a newer bank one wins over yours", async () => {
    await record(parsed({ direction: "credit", amount_paise: 1000, balance_after_paise: 500000, occurred_at: "2026-12-09T09:00:00+05:30" }));
    await setAccountBalance({ db, engine }, account, 1_234_550, new Date("2026-12-10T08:00:00+05:30"));
    await record(parsed({ amount_paise: 4550, occurred_at: "2026-12-10T09:00:00+05:30" }));
    expect(accountBalance(db, account)).toMatchObject({ balancePaise: 1_230_000, basis: "set", since: 1 });
    await record(parsed({ amount_paise: 100, balance_after_paise: 999_900, occurred_at: "2026-12-10T10:00:00+05:30", counterparty_raw: "TEA" }));
    expect(accountBalance(db, account)).toMatchObject({ balancePaise: 999_900, basis: "bank", since: 0 });
    await clearAccountBalance({ db, engine }, account);
    expect(accountBalance(db, account).basis).toBe("bank");
  });

  it("leaves out an excluded payment, and refuses a card or a bad amount", async () => {
    await setAccountBalance({ db, engine }, account, 100000, new Date("2026-12-10T08:00:00+05:30"));
    const id = await record(parsed({ amount_paise: 30000 }));
    await engine.upsert("transactions", { id, status: "excluded" });
    expect(accountBalance(db, account).balancePaise).toBe(100000);
    const card = await engine.upsert("accounts", { kind: "card", institution: "HDFC Bank", last4: "5678", is_own: 1 });
    await expect(setAccountBalance({ db, engine }, card, 100, new Date())).rejects.toThrow(/credit card/);
    await expect(setAccountBalance({ db, engine }, account, 1.5, new Date())).rejects.toThrow(/rupees/);
  });

  it("reads rupees as typed, without floats", () => {
    expect(rupeesToPaise("12,500.5")).toBe(1_250_050);
    expect(rupeesToPaise("₹ 2200.02")).toBe(220002);
    expect(rupeesToPaise("-300")).toBe(-30000);
    expect(rupeesToPaise("Rs.0.07")).toBe(7);
    expect(rupeesToPaise("12.345")).toBeNull();
    expect(rupeesToPaise("abc")).toBeNull();
  });
});

describe("money from your own name (CR-045)", () => {
  it("matches the words in any order, and names the bank cut short", () => {
    const mine = ["Rajib Mahata"];
    expect(isOwnName(mine, "RAJIB MAHATA")).toBe(true);
    expect(isOwnName(mine, "MAHATA RAJIB")).toBe(true);
    expect(isOwnName(mine, "Mr RAJIB MAHAT")).toBe(true);
    expect(isOwnName(mine, "RAJIB")).toBe(false);
    expect(isOwnName(mine, "RAJIB KUMAR")).toBe(false);
    expect(isOwnName(mine, "RAJIB M")).toBe(false);
    expect(isOwnName(mine, "SWIGGY")).toBe(false);
    expect(isOwnName(["Rajib Kumar Mahata"], "RAJIB MAHATA")).toBe(true);
  });

  it("asks for a full name in letters", () => {
    expect(ownNameProblem("Rajib")).toMatch(/first and last/);
    expect(ownNameProblem("Rajib 1234")).toMatch(/letters only/);
    expect(ownNameProblem("Rajib Mahata")).toBeNull();
  });

  it("labels the HDFC IMPS credit from your own name as a self transfer, not income", async () => {
    const id = await record(parsed({ direction: "credit", amount_paise: 220000, counterparty_raw: "RAJIB MAHATA", mode: "imps", ref_no: "634810634341" }));
    const other = await record(parsed({ direction: "credit", amount_paise: 5000, counterparty_raw: "RAMESH KUMAR" }));
    expect(await setOwnNames({ db, engine }, ["  rajib   mahata "])).toBe(1);
    expect(ownNames(db)).toEqual(["RAJIB MAHATA"]);
    expect(engine.get("transactions", id)).toMatchObject({ flow_type: "own_move", category_id: "cat:own_move.self_transfer", rule_id: "own_move.own_name", label_source: "rule" });
    expect(engine.get("transactions", other)?.["flow_type"]).toBeNull();
    expect(await labelOwnNameMoves({ db, engine })).toBe(0); // safe to run again
  });

  it("pairs with the debit of your other account when it arrives, and respects your say", async () => {
    await setOwnNames({ db, engine }, ["Rajib Mahata"]);
    const sbi = await engine.upsert("accounts", { kind: "bank", institution: "State Bank of India", last4: "1234", is_own: 1 });
    const credit = await record(parsed({ direction: "credit", amount_paise: 220000, counterparty_raw: "RAJIB MAHATA" }));
    await labelOwnNameMoves({ db, engine });
    const debit = await engine.upsert("transactions", {
      account_id: sbi, occurred_at: "2026-12-10T09:59:00+05:30", amount_paise: 220000, direction: "debit", status: "auto", source: "sms", source_hash: "x",
    });
    expect((await pairOwnMoves({ db, engine })).paired).toBe(1);
    expect(engine.get("transactions", debit)).toMatchObject({ paired_with: credit, category_id: "cat:own_move.self_transfer" });
    await unpairOwnMove({ db, engine }, credit);
    await labelOwnNameMoves({ db, engine });
    expect(engine.get("transactions", credit)?.["flow_type"]).toBeNull(); // you said it is not a move: never again
  });

  it("removing a name lets its payments be labelled again; your own label stays", async () => {
    const id = await record(parsed({ direction: "credit", amount_paise: 220000, counterparty_raw: "RAJIB MAHATA" }));
    const mine = await record(parsed({ direction: "credit", amount_paise: 1000, counterparty_raw: "RAJIB MAHATA" }));
    await engine.upsert("transactions", { id: mine, flow_type: "income", category_id: "cat:income.other", label_source: "user", status: "confirmed" });
    await setOwnNames({ db, engine }, ["Rajib Mahata"]);
    expect(engine.get("transactions", mine)?.["flow_type"]).toBe("income");
    await setOwnNames({ db, engine }, []);
    expect(engine.get("transactions", id)).toMatchObject({ flow_type: null, rule_id: null });
    await expect(setOwnNames({ db, engine }, ["Rajib"])).rejects.toThrow(/first and last/);
  });
});

describe("ICICI prints three digits (CR-045)", () => {
  it("a message with XX643 finds the account ending 9643 instead of adding a new one", async () => {
    const { id } = await recordParsed({ db, engine }, parsed({ account_last4: "643" }), { source: "sms", sourceHash: "icici", header: "HDFCBK" });
    expect(engine.get("transactions", id)?.["account_id"]).toBe(account);
    expect(db.all("SELECT 1 FROM accounts WHERE deleted = 0")).toHaveLength(1);
  });
});
