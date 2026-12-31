// CR-083: an autopay alert is not a payment. CR-084: payees with a number in front, and a payee name you can change.
import { beforeEach, describe, expect, it } from "vitest";
import {
  accountBalance, captureSms, correctLabel, markIsPayment, markNotPayment, markSavedAlerts, markTwinMessages, paymentsToPayee, recordParsed, rereadSms, renamePayee, setKind, sourceHash, keepSource,
  type LabelEnv, type ParsedTxn, type SmsMessage,
} from "../src/agents/index";
import type { ProcessApi } from "../src/agents/process-api";
import { mergeStatement } from "../src/agents/ledger";
import { phoneReadsSms } from "../src/sms/index";
import { activityList, flowTotals, monthRange, transactionDetail } from "../src/views/index";
import { totalBehind } from "../src/views/behind";
import { FakeServer, device, newKey } from "./helpers";

const NOW = Date.parse("2026-12-20T10:00:00+05:30");
const FROM = "VM-HDFCBK-S";
const ALERT: SmsMessage = { sender: FROM, receivedAt: "2026-12-10T10:00:00+05:30", body: "AutoPay Alert!\nYour HDFC Bank Credit Card 4321 bill\nTotal Amt: Rs.750\nwill be deducted from your A/C 8765 on 12/DEC/2026. Ignore if paid" };
const REAL: SmsMessage = { sender: FROM, receivedAt: "2026-12-12T08:00:00+05:30", body: "Rs.750.00 debited from A/c XX8765 on 12-12-26 towards NACH-HDFC CARD. Ref 634912340099" };
const BALANCE: SmsMessage = { sender: FROM, receivedAt: "2026-12-01T09:00:00+05:30", body: "Available Bal in HDFC Bank A/c XX8765 as on 01-DEC-26 is INR 10,000.00" };
const sent = (to: string, at = "2026-12-14T09:00:00+05:30", ref = "634812345678"): SmsMessage => ({ sender: FROM, receivedAt: at, body: `Sent Rs.25.50\nFrom HDFC Bank A/C *8765\nTo ${to}\nOn 14/12/26\nRef ${ref}\nNot You?\nCall 18002586161` });

let env: LabelEnv;
beforeEach(async () => {
  const d = await device(new FakeServer(), await newKey(), "dev-a", () => NOW);
  const api = new Proxy({}, { get: () => async () => { throw new Error("no server in this test"); } }) as ProcessApi;
  env = { db: d.db, engine: d.engine, api: phoneReadsSms(api), hash: (s) => `h:${s}`, now: () => NOW };
});

const spent = (): number => flowTotals(env.db, ...range()).spentPaise;
const range = (): [string, string] => [monthRange("2026-12").from, monthRange("2026-12").to];
const only = (): string => env.db.all<{ id: string }>("SELECT id FROM transactions WHERE deleted = 0")[0]!.id;
const count = (): number => env.db.all("SELECT 1 FROM transactions WHERE deleted = 0").length;

/** What an older version did with a message: it was saved as a debit on the day it came. */
async function savedBefore(m: SmsMessage, over: Partial<ParsedTxn> = {}): Promise<string> {
  const hash = await sourceHash(m);
  const t: ParsedTxn = { amount_paise: 75000, direction: "debit", mode: "other", account_last4: "8765", account_kind: "bank", counterparty_raw: null, ref_no: null, balance_after_paise: null, occurred_at: m.receivedAt, codes: [], ...over };
  const r = await recordParsed(env, t, { source: "sms", sourceHash: hash, header: "HDFCBK" });
  keepSource(env.db, hash, m, new Date(m.receivedAt).toISOString());
  return r.id;
}

describe("autopay alerts (CR-083)", () => {
  it("does not record a new alert, and counts the real deduction once", async () => {
    await captureSms(env, [BALANCE, ALERT]);
    expect([count(), spent()]).toEqual([0, 0]);
    await captureSms(env, [REAL]);
    expect([count(), spent()]).toEqual([1, 75000]);
    const account = env.db.all<{ id: string }>("SELECT id FROM accounts WHERE deleted = 0")[0]!.id;
    expect(accountBalance(env.db, account).balancePaise).toBe(925000);
  });

  it("crosses out an alert saved before, even one you labelled, and keeps it on every reading", async () => {
    const id = await savedBefore(ALERT);
    await correctLabel(env, id, "spending.credit_card_bill");
    await captureSms(env, [REAL]);
    expect(spent()).toBe(150000);
    expect(await markSavedAlerts(env)).toBe(1);
    expect(spent()).toBe(75000);
    expect(transactionDetail(env.db, id)?.notPayment).toBe(true);
    expect(activityList(env.db, { month: "2026-12" }).filter((t) => t.notPayment).map((t) => t.id)).toEqual([id]);
    expect(activityList(env.db, { month: "2026-12", filter: "spending" }).some((t) => t.id === id)).toBe(false);
    expect(totalBehind(env.db, { of: "spent", month: "2026-12" }).leftOut).toContainEqual({ label: "Marked as not a payment", paise: 75000 });
    await rereadSms(env, [ALERT, REAL]);
    expect([count(), spent()]).toEqual([2, 75000]);
  });

  it("puts one back with its label, and does not mark it by itself again", async () => {
    const id = await savedBefore(ALERT);
    await correctLabel(env, id, "spending.credit_card_bill");
    await markSavedAlerts(env);
    await markIsPayment(env, id);
    expect(spent()).toBe(75000);
    expect(transactionDetail(env.db, id)).toMatchObject({ notPayment: false, categoryKey: "spending.credit_card_bill" });
    env.db.run("DELETE FROM device_flags");
    expect(await markSavedAlerts(env)).toBe(0);
    await rereadSms(env, [ALERT]);
    expect(spent()).toBe(75000);
  });

  it("leaves a payment that something else reported too", async () => {
    const id = await savedBefore(ALERT);
    await env.engine.upsert("transaction_sources", { transaction_id: id, source: "statement", source_hash: "line-1" });
    expect(await markSavedAlerts(env)).toBe(0);
    expect(spent()).toBe(75000);
  });

  it("marks one by hand, and no later label or duplicate check brings it back", async () => {
    await captureSms(env, [REAL]);
    const id = only();
    await markNotPayment(env, id);
    expect(spent()).toBe(0);
    await setKind(env, id, "expenses");
    await markTwinMessages(env);
    expect(spent()).toBe(0);
  });

  it("never joins the real payment, or its statement line, to an alert that is crossed out", async () => {
    const id = await savedBefore({ ...ALERT, receivedAt: "2026-12-12T07:59:00+05:30" });
    await markNotPayment(env, id);
    await captureSms(env, [REAL]);
    expect([count(), spent()]).toEqual([2, 75000]);
    const account = String(env.engine.get("transactions", id)?.["account_id"]);
    const line = await recordParsed(env, { amount_paise: 75000, direction: "debit", mode: "nach", account_last4: null, account_kind: "bank", counterparty_raw: null, ref_no: null, balance_after_paise: null, occurred_at: "2026-12-12T00:00:00+05:30", codes: [] }, { source: "statement", sourceHash: "line-2", header: null, accountId: account });
    await mergeStatement(env, line.id);
    expect([count(), spent()]).toEqual([2, 75000]);
  });

  it("frees the other side of a move", async () => {
    const id = await savedBefore(ALERT);
    const other = await env.engine.upsert("transactions", { occurred_at: ALERT.receivedAt, amount_paise: 75000, direction: "credit", status: "auto", source: "sms", source_hash: "other-leg", flow_type: "own_move", category_id: "cat:own_move.self_transfer", label_source: "structural", paired_with: id });
    await env.engine.upsert("transactions", { id, flow_type: "own_move", category_id: "cat:own_move.self_transfer", label_source: "structural", paired_with: other });
    await markNotPayment(env, id);
    expect(env.engine.get("transactions", other)).toMatchObject({ paired_with: null, category_id: null });
  });
});

describe("payee names (CR-084)", () => {
  it("reads the shop behind a store number", async () => {
    await captureSms(env, [sent("13250 Apollo Pharmacy")]);
    expect(transactionDetail(env.db, only())?.payee).toBe("Apollo Pharmacy");
  });

  it("fills the name of a payment saved without one when messages are read again", async () => {
    const m = sent("13250 Apollo Pharmacy");
    const id = await savedBefore(m, { amount_paise: 2550, ref_no: "634812345678" });
    expect(transactionDetail(env.db, id)?.payee).toBe("Unknown payee");
    await rereadSms(env, [m]);
    expect(transactionDetail(env.db, id)?.payee).toBe("Apollo Pharmacy");
  });

  it("renames a payee for every payment, new ones too, and back", async () => {
    await captureSms(env, [sent("APLO PHRM")]);
    const id = only();
    await renamePayee(env, id, "  Apollo   Pharmacy ", true);
    await captureSms(env, [sent("APLO PHRM", "2026-12-15T09:00:00+05:30", "634812345679")]);
    expect(activityList(env.db, {}).map((t) => t.payee)).toEqual(["Apollo Pharmacy", "Apollo Pharmacy"]);
    expect(paymentsToPayee(env, id)).toBe(2);
    await renamePayee(env, id, "APLO PHRM", true);
    expect(transactionDetail(env.db, id)?.payee).toBe("APLO PHRM");
  });

  it("renames one payment only, keeps your label, and reading again does not undo it", async () => {
    const m = sent("RAVI STORES");
    await captureSms(env, [m, sent("RAVI STORES", "2026-12-15T09:00:00+05:30", "634812345679")]);
    const id = activityList(env.db, {})[1]!.id;
    await correctLabel(env, id, "spending.other");
    await renamePayee(env, id, "Apollo Pharmacy", false);
    await rereadSms(env, [m]);
    expect(activityList(env.db, {}).map((t) => t.payee)).toEqual(["RAVI STORES", "Apollo Pharmacy"]);
    expect(transactionDetail(env.db, id)?.categoryKey).toBe("spending.other");
  });

  it("names a payment the bank named no one for, and refuses an empty name", async () => {
    await captureSms(env, [sent("9876543210")]);
    const id = only();
    await expect(renamePayee(env, id, "   ", true)).rejects.toThrow("Type the name");
    await renamePayee(env, id, "Apollo Pharmacy", true);
    expect(transactionDetail(env.db, id)?.payee).toBe("Apollo Pharmacy");
  });
});
