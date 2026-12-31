import { beforeEach, describe, expect, it } from "vitest";
import { accountBalance, askBalance, balanceCheck, captureSms, ensureCategories, removeUpiId, saveUpiId, setAccountBalance, type CaptureEnv } from "../src/agents/index";
import { BANKS, bankContact, wayLink } from "../src/banks";
import { phoneReadsSms } from "../src/sms/index";
import { readBalances } from "../src/sms/parse";
import type { ProcessApi } from "../src/agents/process-api";
import { accountList } from "../src/views/index";
import { FakeServer, device, newKey } from "./helpers";

const START = Date.parse("2026-12-31T10:00:00+05:30");
const at = (minutes: number): Date => new Date(START + minutes * 60_000);

describe("the list of banks (CR-088)", () => {
  it("gives every bank a page of its own bank, over https, in house style", () => {
    for (const b of BANKS) {
      expect(new URL(b.page).protocol).toBe("https:");
      expect(new URL(b.page).hostname).toMatch(/\.bank\.in$|^ippbonline\.bank\.in$|(?:^|\.)(?:dbs\.com\.sg|emiratesnbd\.com|citi\.com|chase\.com|bankofamerica\.com|wellsfargo\.com|barclays\.co\.uk)$/);
      expect(`${b.name}${b.note ?? ""}`).not.toMatch(/['’—]/);
      expect(b.name.toLowerCase()).toMatch(b.match);
    }
  });

  it("holds only numbers that can be dialled in full", () => {
    for (const b of BANKS)
      for (const w of b.ways) expect(wayLink(w)).toMatch(b.abroad ? /^tel:\+\d{10,13}$/ : /^(?:tel|sms):(?:1800\d{4}|1800\d{6,7}|[6-9]\d{9})(?:\?body=BAL%20)?$/);
  });

  it.each([
    ["SBI", "SBI"], ["State Bank of India", "SBI"], ["HDFC Bank", "HDFC Bank"], ["Indian Bank", "Indian Bank"], ["South Indian Bank", "South Indian Bank"],
    ["Indian Overseas Bank", "Indian Overseas Bank"], ["Union Bank of India", "Union Bank of India"], ["Central Bank of India", "Central Bank of India"],
    ["Bank of India", "Bank of India"], ["Punjab and Sind Bank", "Punjab and Sind Bank"], ["PNB", "Punjab National Bank"], ["DBS Bank", "DBS Bank"], ["DBS Singapore", "DBS Singapore"],
    ["bank of  baroda", "Bank of Baroda"], ["IDFC First Bank", "IDFC First Bank"],
  ])("knows %s", (typed, name) => expect(bankContact(typed)?.name).toBe(name));

  it("does not guess a bank it does not know", () => {
    for (const other of ["Demo Bank", "Cash", "Paytm", ""]) expect(bankContact(other)).toBeNull();
  });

  it("opens the dialler or a begun text, never a call by itself", () => {
    expect(wayLink({ kind: "missed_call", number: "1800 419 5959" })).toBe("tel:18004195959");
    expect(wayLink({ kind: "sms", number: "62922 07155", text: "BAL " })).toBe("sms:6292207155?body=BAL%20");
  });
});

describe("the reply of the bank", () => {
  let env: CaptureEnv;
  let sbi: string;
  const api = phoneReadsSms({} as ProcessApi);
  const sms = (sender: string, body: string, minutes: number) => captureSms(env, [{ sender, body, receivedAt: at(minutes).toISOString() }]);
  const now = (id: string) => accountBalance(env.db, id).balancePaise;

  beforeEach(async () => {
    const d = await device(new FakeServer(), await newKey(), "dev-a", () => START);
    env = { db: d.db, engine: d.engine, api };
    await ensureCategories(env);
    sbi = await env.engine.upsert("accounts", { kind: "bank", institution: "SBI", last4: "1234", is_own: 1 });
  });

  it("updates the balance, over one you typed before it", async () => {
    await setAccountBalance(env, sbi, 100_00, at(-60));
    askBalance(env.db, sbi, at(0));
    expect(balanceCheck(env.db, sbi, at(1).getTime())).toBe("waiting");
    await sms("VM-SBIBNK-S", "Dear Customer, Available Bal in A/c XXXXXXXX1234 is Rs. 45,210.50 as on 31-DEC-26. -SBI", 1);
    expect(now(sbi)).toBe(45_210_50);
    expect(accountBalance(env.db, sbi).basis).toBe("bank");
    expect(balanceCheck(env.db, sbi, at(2).getTime())).toBe("answered");
    expect(balanceCheck(env.db, sbi, at(31).getTime())).toBeNull();
    askBalance(env.db, sbi, at(3));
    await setAccountBalance(env, sbi, 100_00, at(4));
    expect(balanceCheck(env.db, sbi, at(5).getTime())).toBeNull(); // typed by you, not a reply
  });

  it("reads a reply that lists several accounts, each with its own balance", async () => {
    const other = await env.engine.upsert("accounts", { kind: "bank", institution: "SBI", last4: "5678", is_own: 1 });
    await sms("VM-SBIBNK-S", "A/c XX1234 Avl Bal Rs 1,000.00; A/c XX5678 Avl Bal Rs 2,000.00 as on 31-Dec-26", 1);
    expect([now(sbi), now(other)]).toEqual([1_000_00, 2_000_00]);
    expect(readBalances("Bal is Rs 1,000.00 in A/c XX1234, Bal is Rs 2,000.00 in A/c XX5678").map((b) => b.paise)).toEqual([1_000_00, 2_000_00]);
  });

  it("takes a reply without an account number only as the answer to a check, for the only account of that bank", async () => {
    const bare = "Your available balance is Rs 5,400.00. Thank you for banking with us";
    await sms("VM-SBIBNK-S", bare, 1);
    expect(now(sbi)).toBeNull(); // nothing was asked
    askBalance(env.db, sbi, at(5));
    await sms("VM-HDFCBK-S", bare, 6);
    expect(now(sbi)).toBeNull(); // another bank
    await sms("VM-SBIBNK-S", bare, 7);
    expect(now(sbi)).toBe(5_400_00);
    await sms("VM-SBIBNK-S", bare.replace("5,400", "7,700"), 8);
    expect(now(sbi)).toBe(5_400_00); // one reply for one check
    askBalance(env.db, sbi, at(9));
    for (const other of ["Minimum available balance of Rs 10,000 must be kept to avoid charges", "Your reward points balance is 2500", "Your FASTag available balance is Rs 300"]) await sms("VM-SBIBNK-S", other, 9.5);
    expect(now(sbi)).toBe(5_400_00); // not what the account holds
    await env.engine.upsert("accounts", { kind: "bank", institution: "SBI", last4: "5678", is_own: 1 });
    askBalance(env.db, sbi, at(10));
    await sms("VM-SBIBNK-S", bare.replace("5,400", "9,900"), 11);
    expect(now(sbi)).toBe(5_400_00); // it could be either account
  });

  it("reads the balance although the text also names a card to block", async () => {
    await sms("VM-SBIBNK-S", "Avl Bal in A/c XX1234 is Rs 1,000.00. Not you? Block card ending 5678", 1);
    expect(now(sbi)).toBe(1_000_00);
  });

  it("does not take a balance from a sender that is not a bank", async () => {
    askBalance(env.db, sbi, at(0));
    await sms("+919876543210", "Available Bal in A/c XX1234 is Rs. 9,99,999.00", 1);
    expect(now(sbi)).toBeNull();
  });
});

describe("UPI IDs on the accounts page", () => {
  it("are added, changed and removed, and never twice", async () => {
    const d = await device(new FakeServer(), await newKey(), "dev-a", () => START);
    const id = await d.engine.upsert("accounts", { kind: "bank", institution: "SBI", last4: "1234", is_own: 1 });
    const list = () => accountList(d.db)[0]!.upiIds;
    await expect(saveUpiId(d, id, "asha")).rejects.toThrow("looks like name@bank");
    await saveUpiId(d, id, " Asha@SBI ");
    expect(list().map((u) => u.value)).toEqual(["asha@sbi"]);
    await expect(saveUpiId(d, id, "asha@sbi")).rejects.toThrow("already added");
    await saveUpiId(d, id, "asha2@sbi", list()[0]!.id);
    expect(list().map((u) => u.value)).toEqual(["asha2@sbi"]);
    await removeUpiId(d, list()[0]!.id);
    expect(list()).toEqual([]);
  });
});
