import { beforeEach, describe, expect, it } from "vitest";
import {
  accountBalance, captureSms, correctLabel, ensureCategories, runPipeline, setOwnNames, suspectedDuplicates, unmarkDuplicate,
  type LabelEnv, type ProcessApi,
} from "../src/agents/index";
import { searchHasher } from "../src/crypto/index";
import { phoneReadsSms } from "../src/sms/index";
import { homeView } from "../src/views/index";
import { FakeServer, device, newKey } from "./helpers";

// CR-092: a transfer from one HDFC account of yours to another, in the words HDFC uses. Made-up numbers.
const NOW = Date.parse("2027-01-01T20:00:00+05:30");
const none = async (): Promise<never> => { throw new Error("unused"); };
const api = phoneReadsSms({ cas: none, excel: none, sms: none, payments: none, detect: none, statement: none, train: none, classify: async (items: { ref: string }[]) => items.map((i) => ({ ref: i.ref, label: null })) } as unknown as ProcessApi);

const R = "700112345678";
const D = "01-01-27";
const upiOut = (to = "RAJIB MAHATA", ref = R): string => `Sent Rs.5000.00\nFrom HDFC Bank A/C *1234\nTo ${to}\nOn 01/01/27\nRef ${ref}\nNot You?\nCall 18002586161`;
const upiIn = (ref = R, vpa = "rajib.m@okhdfcbank"): string => `Credit Alert!\nRs.5000.00 credited to HDFC Bank A/c XX5678 on ${D} from VPA ${vpa} (UPI ${ref})`;
const toAccount = (last4 = "5678", ref = R): string => `HDFC Bank:Rs. 5000.00 debited from a/c *1234 on 01/01/27 to a/c **${last4} (UPI Ref No. ${ref}). Not you? Call on 18002586161 to report`;
const deposited = (why: string, balance = ""): string => `Update! INR 5,000.00 deposited in HDFC Bank A/c XX5678 on 01-JAN-27 for ${why}.${balance ? `Avl bal INR ${balance}.` : ""} Cheque deposits in A/C are subject to clearing`;
const TPT = "XXXXXXXXXX1234-TPT-SELF-RAJIB MAHATA";
const impsIn = (balance = "", ref = R): string => `Received!\nINR 5,000.00 in HDFC Bank A/c xx5678\nOn ${D}\nFor IMPS -RAJIB MAHATA- ${ref}${balance ? `\nAvl bal INR ${balance}` : ""}`;
const neftOut = `HDFC Bank: INR 5,000.00 debited from A/c XX1234 on ${D} towards NEFT. UTR HDFCH27001123456.`;
const neftNote = (last4: string): string => `HDFC Bank : NEFT money transfer Ref HDFCH27001123456 for INR 5,000.00 has been credited to A/c XX${last4} on ${D} at 10:15:30`;

let env: LabelEnv;
let laptop: LabelEnv; // the same person, without the text of the messages
let clock: number;
let sync: () => Promise<void>;
let a1234: string;
let a5678: string;
const tell = async (...messages: [string, string][]): Promise<void> => {
  await captureSms(env as never, messages.map(([time, body]) => ({ sender: "VM-HDFCBK", body, receivedAt: `2027-01-01T${time}:00+05:30` })));
};
const run = (now = NOW) => runPipeline(env, { show: () => undefined }, now);
const home = () => {
  const h = homeView(env.db, "2027-01", NOW);
  return [h.incomePaise / 100, h.spentPaise / 100, h.movedPaise / 100]; // income, spent, moved
};
const MOVE = [0, 0, 5000];
const balances = (): (number | null)[] => [a1234, a5678].map((id) => (accountBalance(env.db, id).balancePaise ?? NaN) / 100);
const rows = () => JSON.stringify(env.db.all("SELECT * FROM transactions ORDER BY id"));
const only = (where: string): Record<string, unknown> => env.db.all<Record<string, string>>(`SELECT * FROM transactions WHERE deleted = 0 AND source != 'set' AND ${where}`)[0]!;

beforeEach(async () => {
  const dk = await newKey();
  const server = new FakeServer();
  clock = NOW;
  const d = await device(server, dk, "dev-a", () => NOW);
  const l = await device(server, dk, "dev-b", () => clock);
  env = { db: d.db, engine: d.engine, api, hash: await searchHasher(dk), now: () => NOW };
  laptop = { ...env, db: l.db, engine: l.engine };
  sync = async () => {
    for (const x of [d, l, d, l]) await x.engine.sync();
  };
  await ensureCategories(env);
  const bank = async (last4: string): Promise<string> => {
    const id = await d.engine.upsert("accounts", { kind: "bank", institution: "HDFC Bank", last4, is_own: 1, needs_review: 0 });
    // Rs 10,000 in each account the day before.
    await d.engine.upsert("transactions", { account_id: id, occurred_at: "2026-12-31T10:00:00+05:30", amount_paise: 100, direction: "debit", mode: "upi", status: "auto", source: "set", source_hash: last4, balance_after_paise: 10_000_00 });
    return id;
  };
  a1234 = await bank("1234");
  a5678 = await bank("5678");
});

describe("problem 1: the bank names your other account by its number", () => {
  it.each([TPT, "XXXXXXXXXX1234-TPT-RENT JAN-RAJIB MAHATA"])("no reference in common: %s", async (why) => {
    await tell(["10:00", toAccount()], ["10:00", deposited(why)]);
    await run();
    expect(home()).toEqual(MOVE);
    expect(balances()).toEqual([5000, 15000]);
    const before = rows();
    await run();
    expect(rows()).toBe(before);
  });
  it("does not join a payment to account 4444 with money that arrived in 5678", async () => {
    await tell(["10:00", toAccount("4444")], ["10:01", deposited(TPT)]);
    await run();
    expect(home()).toEqual([5000, 5000, 0]);
  });
});

describe("problem 2: one credit told by two messages", () => {
  it.each([["10:00"], ["10:06"], ["10:20"]])("IMPS, told again at %s", async (time) => {
    await tell(["10:00", toAccount()], ["10:00", impsIn()], [time, deposited("IMPS-RAJIB MAHATA")]);
    await run();
    expect(home()).toEqual(MOVE);
    expect(balances()).toEqual([5000, 15000]);
    const before = rows();
    await run();
    expect(rows()).toBe(before);
  });
  it("also when the second message comes after the first was joined, or neither shares the reference of the debit", async () => {
    await setOwnNames(env, ["RAJIB MAHATA"]);
    await tell(["10:00", toAccount("5678", "700100000001")], ["10:00", impsIn()]);
    await run();
    await tell(["10:09", deposited(TPT)]);
    await run();
    expect(home()).toEqual(MOVE);
    expect(balances()).toEqual([5000, 15000]);
  });
  it("both unmatched at once: asks while the app does not know your name, counts once when it does", async () => {
    await tell(["10:00", toAccount("5678", "700100000001")], ["10:00", impsIn()], ["10:09", deposited(TPT)]);
    await run();
    expect(home()[0]).toBe(5000);
    expect(suspectedDuplicates(env.db)).toHaveLength(1);
    await setOwnNames(env, ["RAJIB MAHATA"]);
    await run();
    expect(home()).toEqual(MOVE);
  });
  it("hours later when the balance after it is the same, and never when the balances differ", async () => {
    await tell(["10:00", toAccount()], ["10:00", impsIn("15,000.00")], ["14:00", deposited("IMPS-RAJIB MAHATA", "15,000.00")]);
    await run();
    expect(home()).toEqual(MOVE);
    await tell(["15:00", deposited("IMPS-RAJIB MAHATA", "20,000.00")]);
    await run();
    expect(home()).toEqual([5000, 0, 5000]);
  });
  it("money from someone else with the same amount stays income", async () => {
    await tell(["10:00", toAccount()], ["10:00", upiIn()], ["10:10", upiIn("700155555555", "asha@okaxis")]);
    await run();
    expect(home()).toEqual([5000, 0, 5000]);
  });
  it("you can take it back, and it stays", async () => {
    await tell(["10:00", toAccount()], ["10:00", impsIn()], ["10:06", deposited("IMPS-RAJIB MAHATA")]);
    await run();
    await unmarkDuplicate(env, String(only("duplicate_of IS NOT NULL")["id"]));
    await run();
    expect(home()).toEqual([5000, 0, 5000]);
  });
  it("two transfers of your own with their own references are not one", async () => {
    await setOwnNames(env, ["RAJIB MAHATA"]);
    await tell(["10:00", toAccount()], ["10:00", deposited(TPT)]);
    await run();
    await tell(["10:10", impsIn("", "700100000002")], ["10:20", impsIn("", "700100000003")]);
    await run();
    expect(balances()).toEqual([5000, 20000]); // one of them may be the message about the first, never both
    expect(home()[0]).toBe(0);
  });
  it("an IMPS and a NEFT are two payments", async () => {
    await tell(["10:00", toAccount()], ["10:00", impsIn()], ["10:20", deposited("NEFT")]);
    await run();
    expect(home()).toEqual([5000, 0, 5000]);
  });
  it("comes back when its own debit turns up", async () => {
    await tell(["10:00", toAccount()], ["10:00", impsIn()], ["10:06", deposited("IMPS-RAJIB MAHATA")]);
    await run();
    await tell(["10:06", toAccount("5678", "700100000009")]);
    await run();
    expect(home()).toEqual([0, 0, 10000]);
    expect(balances()).toEqual([0, 20000]);
  });
  it("without a move, asks instead of hiding", async () => {
    await tell(["10:00", `Received!\nINR 5,000.00 in HDFC Bank A/c xx5678\nOn ${D}\nFor IMPS -ASHA RAO- ${R}`], ["10:06", deposited("IMPS-ASHA RAO")]);
    await run();
    expect(home()[0]).toBe(10000);
    expect(suspectedDuplicates(env.db)).toHaveLength(1);
  });
});

describe("problem 3: only one side is known", () => {
  it.each(["UPI ID", "your name"])("a debit to your other account moves both balances, and the late report (from %s) takes the place of the written side", async (how) => {
    await tell(["10:00", toAccount()]);
    await run(Date.parse("2027-01-01T10:05:00+05:30"));
    expect(home()).toEqual(MOVE);
    expect(balances()).toEqual([5000, 10000]); // the bank may still report it
    await run();
    expect(balances()).toEqual([5000, 15000]);
    await tell(["10:01", how === "UPI ID" ? upiIn() : impsIn()]);
    await run();
    expect(home()).toEqual(MOVE);
    expect(balances()).toEqual([5000, 15000]);
    expect(only("direction = 'credit'")["source"]).toBe("sms");
  });
  it("your own label on it stays", async () => {
    await tell(["10:00", toAccount()]);
    await run();
    await correctLabel(env, String(only("direction = 'debit'")["id"]), "spending.shopping");
    await run();
    expect(home()).toEqual([0, 5000, 0]);
    expect(balances()).toEqual([5000, 10000]);
  });
  it("a UPI ID the app does not know, minutes after a transfer to your own name: yours without a second reference, someone else with one", async () => {
    await setOwnNames(env, ["RAJIB MAHATA"]);
    await tell(["10:00", upiOut().replace(/\nRef \d+/, "")], ["10:00", upiIn()]);
    await run();
    expect(home()).toEqual(MOVE);
    await tell(["15:00", upiOut("RAJIB MAHATA", "700100000011")], ["15:20", upiIn("700155555555", "asha@okaxis")]);
    await run();
    expect(home()).toEqual([5000, 0, 10000]);
  });
  it("what you told the app to remember for that account number goes first", async () => {
    await tell(["10:00", toAccount()]);
    await run();
    await correctLabel(env, String(only("direction = 'debit'")["id"]), "spending.shopping", { remember: true });
    await tell(["12:00", toAccount("5678", "700100000012")]);
    await run();
    expect(home()).toEqual([0, 10000, 0]);
  });
  it("a report joined on the phone while the laptop wrote the other side counts once on both", async () => {
    await tell(["10:00", toAccount()]);
    await sync();
    await tell(["10:00", upiIn()]);
    await run();
    await runPipeline(laptop, { show: () => undefined }, NOW);
    for (let i = 0; i < 3; i++) {
      await sync();
      await run();
      await runPipeline(laptop, { show: () => undefined }, NOW);
    }
    await sync();
    for (const e of [env, laptop]) {
      expect(accountBalance(e.db, a5678).balancePaise).toBe(15_000_00);
      expect(homeView(e.db, "2027-01", NOW).incomePaise).toBe(0);
    }
  });
  it("a UPI ID proved yours once is known from then on, until you say otherwise", async () => {
    await tell(["10:00", upiOut()], ["10:00", upiIn()], ["12:00", upiIn("700100000002")]);
    await run();
    expect(home()).toEqual([0, 0, 10000]);
    await correctLabel(env, String(only("ref_no = '700100000002'")["id"]), "income.other_income");
    await tell(["13:00", upiIn("700100000003")]);
    await run();
    expect(home()).toEqual([10000, 0, 5000]);
  });
});

describe("problem 4: a payment to someone else stays an expense", () => {
  it("the note that it arrived is not income and adds no account", async () => {
    await tell(["10:00", neftOut], ["10:15", neftNote("4444")]);
    await run();
    expect(home()).toEqual([0, 5000, 0]);
    expect(env.db.all("SELECT 1 FROM accounts WHERE deleted = 0")).toHaveLength(2);
    expect(balances()).toEqual([5000, 10000]);
    const before = rows();
    await run();
    expect(rows()).toBe(before);
  });
  it("puts right what an older version made of it", async () => {
    await tell(["10:00", neftOut], ["10:15", neftNote("4444")]);
    const [d, c] = [only("direction = 'debit'")["id"], only("direction = 'credit'")["id"]] as string[];
    for (const [id, other] of [[d, c], [c, d]]) await env.engine.upsert("transactions", { id: id!, paired_with: other!, flow_type: "own_move", category_id: "cat:own_move.self_transfer", rule_id: "own_move.reference", label_source: "rule", confidence: 0.99 });
    expect(home()).toEqual(MOVE);
    await run();
    expect(home()).toEqual([0, 5000, 0]);
  });
  it("an account the app only guessed from a note is not yours, and each note is judged by itself", async () => {
    await tell(["09:00", neftNote("4444").replace("HDFCH27001123456", "HDFCH27009999999")], ["10:00", neftOut], ["10:15", neftNote("4444")], ["11:00", toAccount("4444", "700100000007")]);
    await run();
    expect(home()).toEqual([5000, 10000, 0]); // the first note has no payment on this phone
  });
  it("stays away when another device joined it first", async () => {
    await tell(["10:00", neftOut], ["10:15", neftNote("4444")]);
    await sync();
    await run();
    clock += 60_000;
    await runPipeline(laptop, { show: () => undefined }, NOW);
    for (let i = 0; i < 3; i++) {
      await sync();
      await run();
      await runPipeline(laptop, { show: () => undefined }, NOW);
    }
    await sync();
    for (const e of [env, laptop]) expect(homeView(e.db, "2027-01", NOW)).toMatchObject({ incomePaise: 0, spentPaise: 5_000_00, movedPaise: 0 });
  });
  it("becomes a move when you add that account as yours", async () => {
    await tell(["10:00", neftOut], ["10:15", neftNote("4444")]);
    await run();
    await env.engine.upsert("accounts", { kind: "bank", institution: "HDFC Bank", last4: "4444", is_own: 1, needs_review: 0 });
    await run();
    expect(home()).toEqual(MOVE);
  });
  it("an account of yours that the app just found stays", async () => {
    await tell(["10:00", neftOut], ["10:15", `INR 5,000.00 credited to your HDFC Bank A/c XX7777 on ${D} by NEFT. UTR HDFCH27001123456`]);
    await run();
    expect(home()).toEqual(MOVE);
    expect(env.db.all("SELECT 1 FROM accounts WHERE deleted = 0")).toHaveLength(3);
  });
  it("a plain payment to a person or to another account is spending", async () => {
    await tell(["10:00", upiOut("ASHA RAO")], ["11:00", toAccount("4444", "700100000007")]);
    await run();
    expect(home()).toEqual([0, 10000, 0]);
  });
});
