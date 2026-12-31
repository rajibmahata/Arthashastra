import { beforeEach, describe, expect, it } from "vitest";
import { deleteAccount, ensureCategories, institutionName, keepAccount, pairOwnMoves, recordParsed, updateAccount } from "../src/agents/index";
import { BANK_HEADERS } from "../src/agents/sms-headers";
import type { ParsedTxn } from "../src/agents/process-api";
import type { SqlDb } from "../src/db/types";
import type { SyncEngine } from "../src/sync/engine";
import { accountList } from "../src/views/index";
import { FakeServer, device, newKey } from "./helpers";

const START = Date.parse("2026-12-01T10:00:00+05:30");
let db: SqlDb;
let engine: SyncEngine;
let n = 0;

function parsed(over: Partial<ParsedTxn> = {}): ParsedTxn {
  return {
    amount_paise: 25000,
    direction: "debit",
    mode: "upi",
    account_last4: "1234",
    account_kind: "bank",
    counterparty_raw: "SWIGGY",
    ref_no: null,
    balance_after_paise: null,
    occurred_at: "2026-12-01T10:00:00+05:30",
    codes: [],
    ...over,
  };
}
const record = (p: ParsedTxn, header: string | null = "HDFCBK") =>
  recordParsed({ db, engine }, p, { source: "sms", sourceHash: `h${(n += 1)}`, header });
const accounts = (): Record<string, unknown>[] => db.all("SELECT * FROM accounts WHERE deleted = 0");

beforeEach(async () => {
  n = 0;
  const d = await device(new FakeServer(), await newKey(), "dev-a", () => START);
  db = d.db;
  engine = d.engine;
  await ensureCategories({ db, engine });
});

describe("accounts found from messages (CR-025 step 2)", () => {
  it("adds the account a message came from, once, and links the transaction", async () => {
    const a = await record(parsed());
    await record(parsed({ amount_paise: 30000 }));
    expect(accounts()).toHaveLength(1);
    const acc = accounts()[0]!;
    expect(acc["institution"]).toBe("HDFC Bank");
    expect(acc["last4"]).toBe("1234");
    expect(acc["kind"]).toBe("bank");
    expect(acc["source"]).toBe("sms");
    expect(acc["needs_review"]).toBe(1);
    expect(acc["is_own"]).toBe(1);
    expect(engine.get("transactions", a.id)?.["account_id"]).toBe(acc["id"]);
  });

  it("tells a card from a bank account, and two banks with the same digits apart", async () => {
    await record(parsed({ account_kind: "card" }));
    await record(parsed(), "ICICIB");
    await record(parsed(), "HDFCBK");
    expect(accounts().map((a) => `${a["institution"]}|${a["kind"]}`).sort()).toEqual(["HDFC Bank|bank", "HDFC Bank|card", "ICICI Bank|bank"]);
  });

  it("uses an account you already added instead of adding another", async () => {
    await engine.upsert("accounts", { kind: "bank", institution: "HDFC Bank", last4: "1234", is_own: 1 });
    await record(parsed());
    expect(accounts()).toHaveLength(1);
    expect(accounts()[0]!["needs_review"] ?? 0).toBe(0);
  });

  it("adds nothing without the last 4 digits or without a bank sender", async () => {
    await record(parsed({ account_last4: null }));
    await record(parsed(), null);
    expect(accounts()).toHaveLength(0);
  });

  it("Keep clears the review flag", async () => {
    await record(parsed());
    const id = String(accounts()[0]!["id"]);
    await keepAccount({ db, engine }, id);
    expect(accounts()[0]!["needs_review"]).toBe(0);
    expect(accountList(db)[0]!.needsReview).toBe(false);
  });

  it("Delete removes the account, frees its transactions and is not brought back by the next message", async () => {
    const t = await record(parsed());
    const id = String(accounts()[0]!["id"]);
    await deleteAccount({ db, engine }, id);
    expect(accounts()).toHaveLength(0);
    expect(engine.get("transactions", t.id)?.["account_id"]).toBeNull();
    expect(engine.get("transactions", t.id)?.["deleted"]).toBe(0);
    await record(parsed({ amount_paise: 99000 }));
    expect(accounts()).toHaveLength(0);
  });

  it("an account you add yourself again after deleting it works", async () => {
    await record(parsed());
    await deleteAccount({ db, engine }, String(accounts()[0]!["id"]));
    await engine.upsert("accounts", { kind: "bank", institution: "HDFC Bank", last4: "1234", is_own: 1 });
    const t = await record(parsed({ amount_paise: 1000 }));
    expect(engine.get("transactions", t.id)?.["account_id"]).toBe(accounts()[0]!["id"]);
  });

  it("Delete also removes the UPI IDs of that account and releases a pairing", async () => {
    await engine.upsert("accounts", { id: "acc-b", kind: "bank", institution: "ICICI Bank", last4: "9999", is_own: 1 });
    const d = await record(parsed({ amount_paise: 500000, counterparty_raw: null }));
    await engine.upsert("transactions", { id: "c1", account_id: "acc-b", occurred_at: "2026-12-01T10:05:00+05:30", amount_paise: 500000, direction: "credit", source: "sms", source_hash: "hc1" });
    const accId = String(accounts().find((a) => a["last4"] === "1234")!["id"]);
    await engine.upsert("payment_ids", { account_id: accId, kind: "upi", value: "me@hdfcbank" });
    expect((await pairOwnMoves({ db, engine })).paired).toBe(1);
    await deleteAccount({ db, engine }, accId);
    expect(db.all("SELECT 1 FROM payment_ids WHERE deleted = 0 AND account_id = ?", [accId])).toHaveLength(0);
    for (const id of [d.id, "c1"]) {
      expect(engine.get("transactions", id)?.["paired_with"]).toBeNull();
      expect(engine.get("transactions", id)?.["flow_type"]).toBeNull();
    }
  });

  it("Delete keeps a label you set by hand on the other leg", async () => {
    await engine.upsert("accounts", { id: "acc-b", kind: "bank", institution: "ICICI Bank", last4: "9999", is_own: 1 });
    const d = await record(parsed({ amount_paise: 500000 }));
    await engine.upsert("transactions", { id: "c1", account_id: "acc-b", occurred_at: "2026-12-01T10:05:00+05:30", amount_paise: 500000, direction: "credit", source: "sms", source_hash: "hc1", flow_type: "own_move", category_id: "cat:own_move.self_transfer", label_source: "user", rule_id: "user.manual", confidence: 1, status: "confirmed" });
    await engine.upsert("transactions", { id: d.id, flow_type: "own_move", category_id: "cat:own_move.self_transfer", label_source: "rule", rule_id: "own_move.pair", confidence: 0.95 });
    expect((await pairOwnMoves({ db, engine })).paired).toBe(1);
    await deleteAccount({ db, engine }, String(accounts().find((a) => a["last4"] === "1234")!["id"]));
    expect(engine.get("transactions", "c1")?.["paired_with"]).toBeNull();
    expect(engine.get("transactions", "c1")?.["flow_type"]).toBe("own_move");
    expect(engine.get("transactions", "c1")?.["label_source"]).toBe("user");
  });

  it("Update changes the name, bank, kind and last 4 and checks them", async () => {
    await record(parsed());
    const id = String(accounts()[0]!["id"]);
    await updateAccount({ db, engine }, id, { displayName: "Salary account", institution: "HDFC Bank Ltd", last4: "4321", kind: "wallet" });
    const a = accounts()[0]!;
    expect([a["display_name"], a["institution"], a["last4"], a["kind"], a["needs_review"]]).toEqual(["Salary account", "HDFC Bank Ltd", "4321", "wallet", 0]);
    await expect(updateAccount({ db, engine }, id, { last4: "12" })).rejects.toThrow(/4 digits/);
    await expect(updateAccount({ db, engine }, id, { institution: " " })).rejects.toThrow(/name/);
  });

  it("every bank sender header has a bank name", () => {
    for (const h of BANK_HEADERS) expect(institutionName(h), h).toBeTruthy();
  });
});

describe("account balances and moves (CR-025 step 3)", () => {
  it("shows the last balance a message or statement gave, and what moved this month", async () => {
    await engine.upsert("accounts", { id: "acc-a", kind: "bank", institution: "HDFC Bank", last4: "1111", is_own: 1 });
    await engine.upsert("accounts", { id: "acc-b", kind: "bank", institution: "ICICI Bank", last4: "2222", is_own: 1 });
    const put = (id: string, account: string, direction: string, paise: number, at: string, over: Record<string, string | number | null> = {}) =>
      engine.upsert("transactions", { id, account_id: account, direction, amount_paise: paise, occurred_at: at, source: "sms", source_hash: `h-${id}`, ...over });
    await put("a1", "acc-a", "debit", 500000, "2026-12-02T10:00:00+05:30", { balance_after_paise: 2500000 });
    await put("a2", "acc-a", "debit", 100000, "2026-12-09T10:00:00+05:30", { balance_after_paise: 2400000 });
    await put("b1", "acc-b", "credit", 500000, "2026-12-02T10:01:00+05:30");
    await pairOwnMoves({ db, engine });
    const list = accountList(db, "2026-12");
    const a = list.find((x) => x.id === "acc-a")!;
    const b = list.find((x) => x.id === "acc-b")!;
    expect(a.balancePaise).toBe(2400000);
    expect(a.balanceDay).toBe("2026-12-09");
    expect(b.balancePaise).toBeNull();
    expect(a.movedOutPaise).toBe(500000);
    expect(a.movedInPaise).toBe(0);
    expect(b.movedInPaise).toBe(500000);
    expect(b.movedOutPaise).toBe(0);
  });
});
