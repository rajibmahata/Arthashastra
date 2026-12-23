import { beforeEach, describe, expect, it } from "vitest";
import { captureSms, maskAccountNumbers, purgeFailedSms, recordParsed, retryFailedSms, type CaptureEnv } from "../src/agents/index";
import { transactionDetail } from "../src/views/index";
import type { ParsedTxn, ProcessApi, SmsIn, SmsResult } from "../src/agents/process-api";
import { phoneReadsSms } from "../src/sms/index";
import { rereadInbox, syncInbox, PAGE } from "../src/agents/sms-sync";
import { FakeServer, USER, device, newKey } from "./helpers";

const START = Date.parse("2026-12-01T10:00:00+05:30");
const iso = (seconds: number): string => new Date(START + seconds * 1000).toISOString();

function parsed(over: Partial<ParsedTxn> = {}): ParsedTxn {
  return {
    amount_paise: 25000,
    direction: "debit",
    mode: "upi",
    account_last4: "1234",
    account_kind: "bank",
    counterparty_raw: "SWIGGY",
    ref_no: "633512345678",
    balance_after_paise: null,
    occurred_at: iso(0),
    codes: ["UPI"],
    ...over,
  };
}

/** A stand-in for the server: the test decides what each message body parses to. */
class FakeProcess implements ProcessApi {
  calls: SmsIn[][] = [];
  answers = new Map<string, Omit<SmsResult, "index">>();
  async sms(messages: SmsIn[]): Promise<SmsResult[]> {
    this.calls.push(messages);
    return messages.map((m, index) => ({
      index,
      ...(this.answers.get(m.body) ?? { status: "failed" as const, reason: "no_direction", transaction: null }),
    }));
  }
  async classify(): Promise<never> {
    throw new Error("not used");
  }
  async train(): Promise<never> {
    throw new Error("not used");
  }
  async cas(): Promise<never> {
    throw new Error("not used");
  }
  async excel(): Promise<never> {
    throw new Error("not used");
  }
  async payments(): Promise<never> {
    throw new Error("unused");
  }
  async detect(): Promise<never> {
    throw new Error("unused");
  }
  async statement(): Promise<never> {
    throw new Error("not used");
  }
  parse(body: string, txn: ParsedTxn): void {
    this.answers.set(body, { status: "parsed", reason: null, transaction: txn });
  }
  get sent(): SmsIn[] {
    return this.calls.flat();
  }
}

let env: CaptureEnv;
let api: FakeProcess;
let server: FakeServer;
let dk: Uint8Array;

const msg = (body: string, seconds = 0, sender = "VM-HDFCBK") => ({ sender, body, receivedAt: iso(seconds) });
const txns = (): Record<string, unknown>[] => env.db.all("SELECT * FROM transactions WHERE deleted = 0 ORDER BY occurred_at");
const sourceCount = (id: unknown): number =>
  env.db.all("SELECT 1 FROM transaction_sources WHERE deleted = 0 AND transaction_id = ?", [id as string]).length;

beforeEach(async () => {
  server = new FakeServer();
  dk = await newKey();
  const d = await device(server, dk, "dev-a", () => START);
  api = new FakeProcess();
  env = { db: d.db, engine: d.engine, api };
  await d.engine.upsert("accounts", { kind: "bank", institution: "HDFC Bank", last4: "1234" });
});

describe("phone filter (AC2.1)", () => {
  it("sends 150 bank messages and none of the 30 OTP or 20 personal ones", async () => {
    const batch = [
      ...Array.from({ length: 150 }, (_, i) => msg(`Rs ${i + 1}.00 debited from A/c XX1234 on 01-12-26`, i)),
      ...Array.from({ length: 30 }, (_, i) => msg(`Your OTP is 48${String(i).padStart(4, "0")}. Do not share it`, i)),
      ...Array.from({ length: 20 }, (_, i) => msg(`Dinner at 8? ${i}`, i, "+919812345678")),
    ];
    const report = await captureSms(env, batch);
    expect(report.dropped).toBe(50);
    expect(api.sent).toHaveLength(150);
    expect(api.calls.map((c) => c.length)).toEqual([150]);
    expect(api.sent.every((m) => m.body.includes("debited"))).toBe(true);
  });

  it("a scam from a bank looking sender is counted, never sent to the server and never stored", async () => {
    const scam = msg("Your SBI account will be blocked today. Complete KYC now http://bit.ly/3xYkyc", 1);
    const fake = msg("Rs.49,999.00 debited from A/c XX1234 (Ref 123456789012). If not you click http://bit.ly/cancel99 to cancel", 2);
    const real = msg("Rs.250.00 debited from A/c XX1234 on 01-12-26 to VPA shop@ybl (UPI Ref 412345678901). Not you? Call 18002586161.", 3);
    api.parse(real.body, parsed());
    const report = await captureSms(env, [scam, fake, real]);
    expect(report.scam).toBe(2);
    expect(report.created).toBe(1);
    expect(api.sent.map((m) => m.body)).toEqual([real.body]);
    expect(env.db.all("SELECT 1 FROM sms_log WHERE body LIKE '%bit.ly%'")).toHaveLength(0);
    expect(txns()).toHaveLength(1);
  });

  it("sends at most 500 messages per call", async () => {
    const batch = Array.from({ length: 1100 }, (_, i) => msg(`Rs ${i}.00 debited from A/c XX1234`, i));
    await captureSms(env, batch);
    expect(api.calls.map((c) => c.length)).toEqual([500, 500, 100]);
  });
});

describe("capture is idempotent (AC2.2)", () => {
  it("the same messages twice add nothing and are not sent again", async () => {
    api.parse("A debited", parsed());
    const first = await captureSms(env, [msg("A debited")]);
    const again = await captureSms(env, [msg("A debited"), msg("A debited")]);
    expect(first.created).toBe(1);
    expect(again).toMatchObject({ known: 2, created: 0 });
    expect(api.calls).toHaveLength(1);
    expect(txns()).toHaveLength(1);
  });

  it("a repeated message in one batch is processed once", async () => {
    api.parse("A debited", parsed());
    const r = await captureSms(env, [msg("A debited"), msg("A debited")]);
    expect(r).toMatchObject({ known: 1, created: 1 });
  });
});

describe("parse_failed path (AC5.3)", () => {
  it("keeps a failed message with long account numbers masked to the last 4 digits", async () => {
    const body = "Odd new wording: Rs 90.00 gone from A/c 50100123456789";
    await captureSms(env, [msg(body)]);
    expect(env.db.all("SELECT body FROM sms_log")).toEqual([{ body: "Odd new wording: Rs 90.00 gone from A/c XX6789" }]);
  });

  it("keeps the failed message on this device, then parses it after an update", async () => {
    const body = "Odd new wording: Rs 90.00 gone from XX1234";
    const first = await captureSms(env, [msg(body)]);
    expect(first.failed).toBe(1);
    expect(txns()).toHaveLength(0);
    expect(env.db.all("SELECT body, status FROM sms_log")).toEqual([{ body, status: "failed" }]);
    // still failing: the attempt count grows, nothing else changes
    await retryFailedSms(env);
    expect(env.db.all("SELECT attempts FROM sms_log")).toEqual([{ attempts: 2 }]);
    // the template update arrives
    api.parse(body, parsed({ amount_paise: 9000, ref_no: null }));
    const retried = await retryFailedSms(env);
    expect(retried.created).toBe(1);
    expect(env.db.all("SELECT * FROM sms_log")).toHaveLength(0);
    expect(txns()).toHaveLength(1);
  });

  it("purges failed text after the retention period", async () => {
    await captureSms(env, [msg("Odd wording one"), msg("Odd wording two", 5)]);
    expect(purgeFailedSms(env.db, START + 10 * 86_400_000)).toBe(0);
    expect(purgeFailedSms(env.db, START + 100 * 86_400_000)).toBe(2);
    expect(env.db.all("SELECT * FROM sms_log")).toHaveLength(0);
  });

  it("an ignored message leaves no text behind", async () => {
    api.answers.set("Avl bal Rs 10", { status: "ignored", reason: "balance_only", transaction: null });
    await captureSms(env, [msg("Avl bal Rs 10")]);
    expect(env.db.all("SELECT body, sender, status FROM sms_log")).toEqual([{ body: null, sender: null, status: "ignored" }]);
    expect((await captureSms(env, [msg("Avl bal Rs 10")])).known).toBe(1);
  });
});

describe("dedup", () => {
  it("AC6.1: UPI SMS, bank debit SMS and statement line are one transaction with three sources", async () => {
    api.parse("upi", parsed());
    api.parse("bank", parsed({ ref_no: null, balance_after_paise: 90000, occurred_at: iso(60), mode: "other", codes: [] }));
    await captureSms(env, [msg("upi"), msg("bank", 60)]);
    const line = parsed({ occurred_at: iso(90), balance_after_paise: 90000 });
    await recordParsed(env, line, { source: "statement", sourceHash: "stmt-line-1", header: null });
    const all = txns();
    expect(all).toHaveLength(1);
    expect(sourceCount(all[0]!["id"])).toBe(3);
    expect(all[0]).toMatchObject({ ref_no: "633512345678", balance_after_paise: 90000, mode: "upi" });
  });

  it.each([true, false])("merges a reference-less report in either order (ref first: %s)", async (refFirst) => {
    api.parse("with ref", parsed());
    api.parse("no ref", parsed({ ref_no: null, occurred_at: iso(90) }));
    const order = refFirst ? [msg("with ref"), msg("no ref", 90)] : [msg("no ref", 90), msg("with ref")];
    await captureSms(env, order);
    const all = txns();
    expect(all).toHaveLength(1);
    expect(all[0]!["ref_no"]).toBe("633512345678");
    expect(sourceCount(all[0]!["id"])).toBe(2);
  });

  it("AC6.2: same amount ten minutes apart with different references stay two", async () => {
    api.parse("one", parsed({ ref_no: "633500000001" }));
    api.parse("two", parsed({ ref_no: "633500000002", occurred_at: iso(600) }));
    await captureSms(env, [msg("one"), msg("two", 600)]);
    expect(txns()).toHaveLength(2);
  });

  it("does not merge across payees, balances, or beyond three minutes", async () => {
    api.parse("a", parsed({ balance_after_paise: 35000 }));
    api.parse("b", parsed({ ref_no: null, occurred_at: iso(30), balance_after_paise: 10000 })); // other balance
    api.parse("c", parsed({ ref_no: null, occurred_at: iso(600) })); // too far
    api.parse("d", parsed({ ref_no: null, occurred_at: iso(30), counterparty_raw: "ZOMATO" })); // other payee
    await captureSms(env, [msg("a"), msg("b", 30), msg("c", 600), msg("d", 30)]);
    expect(txns()).toHaveLength(4);
  });

  it("two card swipes without references stay two", async () => {
    await env.engine.upsert("accounts", { kind: "card", institution: "HDFC Bank", last4: "5678" });
    const swipe = (shop: string, s: number): ParsedTxn =>
      parsed({ ref_no: null, account_kind: "card", account_last4: "5678", counterparty_raw: shop, occurred_at: iso(s), mode: "card", amount_paise: 10000 });
    api.parse("s1", swipe("CAFE COFFEE DAY", 0));
    api.parse("s2", swipe("CAFE COFFEE DAY", 60));
    await captureSms(env, [msg("s1"), msg("s2", 60)]);
    expect(txns()).toHaveLength(2);
  });

  it("never merges when the account is unknown", async () => {
    api.parse("x", parsed({ account_last4: null }));
    api.parse("y", parsed({ account_last4: null, ref_no: null, occurred_at: iso(30) }));
    await captureSms(env, [msg("x"), msg("y", 30)]);
    expect(txns()).toHaveLength(2);
  });

  it("does not delete a transaction the user already labelled", async () => {
    api.parse("with ref", parsed());
    await captureSms(env, [msg("with ref")]);
    await env.engine.upsert("transactions", { id: txns()[0]!["id"] as string, status: "confirmed", category_id: "cat-food", label_source: "user" });
    api.parse("no ref", parsed({ ref_no: null, occurred_at: iso(60) }));
    await captureSms(env, [msg("no ref", 60)]);
    // the unlabelled newcomer is the one that goes
    const all = txns();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ category_id: "cat-food", status: "confirmed" });
  });
});

describe("accounts and payees", () => {
  it("links the registered account by last 4 and institution; an unknown last 4 adds an account to keep or delete", async () => {
    api.parse("known", parsed());
    api.parse("other", parsed({ account_last4: "7777", ref_no: "999999999999" }));
    await captureSms(env, [msg("known"), msg("other", 5)]);
    const [known, other] = txns();
    expect(known!["account_id"]).not.toBeNull();
    const found = env.db.all("SELECT * FROM accounts WHERE deleted = 0 AND last4 = '7777'");
    expect(found).toHaveLength(1);
    expect(other!["account_id"]).toBe(found[0]!["id"]);
    expect(found[0]!["needs_review"]).toBe(1);
    expect(found[0]!["institution"]).toBe("HDFC Bank");
  });

  it("one counterparty row per payee, whatever the spacing and case", async () => {
    api.parse("p", parsed({ counterparty_raw: "Swiggy  Ltd", ref_no: "111111111111" }));
    api.parse("q", parsed({ counterparty_raw: "SWIGGY LTD", ref_no: "222222222222", occurred_at: iso(900) }));
    await captureSms(env, [msg("p"), msg("q", 900)]);
    expect(env.db.all("SELECT 1 FROM counterparties WHERE deleted = 0")).toHaveLength(1);
  });
});

describe("sync and privacy", () => {
  it("the server never sees SMS text; failed messages are not synced", async () => {
    const body = "Odd wording: Rs 90.00 gone from XX1234 to PRIVATE SHOPNAME";
    api.parse("good one", parsed({ counterparty_raw: "PRIVATE SHOPNAME" }));
    await captureSms(env, [msg("good one"), msg(body, 5)]);
    await env.engine.sync();
    const text = (await server.stored()).map((b) => Buffer.from(b).toString("latin1")).join("");
    expect(text).not.toContain("PRIVATE SHOPNAME");
    expect(text).not.toContain("gone from");
    const other = await device(server, dk, "dev-b", () => START);
    await other.engine.sync();
    expect(other.db.all("SELECT * FROM transactions WHERE deleted = 0")).toHaveLength(1);
    expect(other.db.all("SELECT * FROM sms_log")).toHaveLength(0);
    expect(USER).toBeTruthy();
  });
});

describe("inbox sync (AC2.1, AC2.3)", () => {
  const raw = (n: number, body: string, sender = "VM-HDFCBK") => ({ sender, body, receivedAtMs: START + n * 1000 });
  function reader(all: ReturnType<typeof raw>[]) {
    const asked: number[] = [];
    return {
      asked,
      async readInbox(since: number, limit: number) {
        asked.push(since);
        return all.filter((m) => m.receivedAtMs > since).slice(0, limit);
      },
    };
  }
  const cursor = () => {
    let at: number | null = null;
    return { get: async () => at, set: async (n: number) => void (at = n), value: () => at };
  };

  it("first run reads the last 90 days, then only what is newer than the cursor", async () => {
    api.parse("a", parsed({ ref_no: "r1" }));
    api.parse("b", parsed({ ref_no: "r2", amount_paise: 11100 }));
    const c = cursor();
    const inbox = [raw(1, "a"), raw(2, "an OTP is 123456 do not share", "VM-HDFCBK"), raw(3, "hello", "+919999999999")];
    const r = reader(inbox);
    const first = await syncInbox(env, r, c, START);
    expect(r.asked[0]).toBe(START - 90 * 86_400_000);
    expect(first).toMatchObject({ read: 3, created: 1, dropped: 2 });
    expect(c.value()).toBe(START + 3000);
    inbox.push(raw(4, "b"));
    const second = await syncInbox(env, r, c, START + 10_000);
    expect(r.asked[1]).toBe(START + 3000);
    expect(second).toMatchObject({ read: 1, created: 1 });
    expect(txns()).toHaveLength(2);
  });

  it("a lost cursor reads again but never duplicates", async () => {
    api.parse("a", parsed({ ref_no: "r1" }));
    const r = reader([raw(1, "a")]);
    await syncInbox(env, r, cursor(), START);
    const again = await syncInbox(env, r, cursor(), START);
    expect(again).toMatchObject({ read: 1, known: 1, created: 0 });
    expect(txns()).toHaveLength(1);
  });

  it("reading again records what was missed, adds what the first reading lacked, and never doubles a payment (CR-045)", async () => {
    // First reading: an older parser read "a" without payee or reference, and could not read "b" at all.
    api.parse("a", parsed({ ref_no: null, counterparty_raw: null }));
    const c = cursor();
    const inbox = [raw(1, "a"), raw(2, "b")];
    const r = reader(inbox);
    await syncInbox(env, r, c, START);
    expect(txns()).toHaveLength(1);
    expect(env.db.all("SELECT 1 FROM sms_log WHERE status = 'failed'")).toHaveLength(1);
    // A label the rules gave stays only while the payee stays the same.
    await env.engine.upsert("transactions", { id: String(txns()[0]!["id"]), category_id: "cat:spending.food", flow_type: "spending", label_source: "rule", rule_id: "x" });

    // Better parsers: both are read now. A new message "c" arrived too.
    api.parse("a", parsed({ ref_no: "634812345678", counterparty_raw: "SWIGGY", balance_after_paise: 100000 }));
    api.parse("b", parsed({ ref_no: "r2", amount_paise: 50000, direction: "credit", counterparty_raw: "RAMESH" }));
    api.parse("c", parsed({ ref_no: "r3", amount_paise: 70000 }));
    inbox.push(raw(5, "c"));
    const again = await rereadInbox(env, r, c, START + 10_000);
    expect(r.asked.at(-1)).toBeLessThan(START); // from the start of the 90 days, not from the cursor
    expect(again).toMatchObject({ read: 3, updated: 1, created: 2, failed: 0 });
    expect(txns()).toHaveLength(3);
    const a = txns().find((t) => t["amount_paise"] === 25000)!;
    expect(a).toMatchObject({ ref_no: "634812345678", balance_after_paise: 100000, category_id: null, label_source: null });
    expect(env.db.all("SELECT 1 FROM sms_log WHERE status = 'failed'")).toHaveLength(0);
    expect(c.value()).toBe(START + 5000);

    // Reading again once more changes nothing.
    const third = await rereadInbox(env, r, c, START + 20_000);
    expect(third).toMatchObject({ created: 0, updated: 0, known: 3 });
    expect(txns()).toHaveLength(3);
  });

  it("reading again keeps your own label and never changes amount or direction", async () => {
    api.parse("a", parsed({ ref_no: null, counterparty_raw: null }));
    const r = reader([raw(1, "a")]);
    await syncInbox(env, r, cursor(), START);
    const id = String(txns()[0]!["id"]);
    await env.engine.upsert("transactions", { id, category_id: "cat:spending.food", flow_type: "spending", label_source: "user", status: "confirmed" });
    api.parse("a", parsed({ ref_no: "r9", counterparty_raw: "SWIGGY" }));
    await rereadInbox(env, r, cursor(), START);
    expect(txns()[0]).toMatchObject({ ref_no: "r9", category_id: "cat:spending.food", label_source: "user" });
    api.parse("a", parsed({ amount_paise: 99900 }));
    const out = await rereadInbox(env, r, cursor(), START);
    expect(out.updated).toBe(0);
    expect(txns()[0]!["amount_paise"]).toBe(25000);
  });

  it("reads a big inbox in pages", async () => {
    const all = Array.from({ length: PAGE + 20 }, (_, i) => raw(i + 1, `p${i}`, "+910000000000"));
    const c = cursor();
    const r = reader(all);
    const out = await syncInbox(env, r, c, START);
    expect(out.read).toBe(PAGE + 20);
    expect(r.asked).toHaveLength(2);
  });
});

describe("source message behind a payment (CR-039)", () => {
  const body = "Rs 250.00 debited from A/c 501004567891234 to SWIGGY UPI Ref 633512345678";

  it("keeps sender, time and the text with the account number masked, on this device only", async () => {
    api.parse(body, parsed());
    await captureSms(env, [msg(body, 0)]);
    const rows = env.db.all<{ sender: string; body: string; received_at: string }>("SELECT sender, body, received_at FROM sms_source");
    expect(rows).toEqual([{ sender: "VM-HDFCBK", body: "Rs 250.00 debited from A/c XX1234 to SWIGGY UPI Ref 633512345678", received_at: iso(0) }]);
    await env.engine.sync();
    const text = (await server.stored()).map((b) => Buffer.from(b).toString("latin1")).join("");
    expect(text).not.toContain("debited from");
    const other = await device(server, dk, "dev-b", () => START);
    await other.engine.sync();
    expect(other.db.all("SELECT * FROM sms_source")).toHaveLength(0);
    expect(other.db.all("SELECT * FROM transactions WHERE deleted = 0")).toHaveLength(1);
    expect(transactionDetail(other.db, other.db.all<{ id: string }>("SELECT id FROM transactions")[0]!.id)!.origins).toEqual([{ kind: "Bank message", message: null }]);
  });

  it("shows every message joined into one payment in the detail view", async () => {
    const second = "UPI txn Rs 250 to SWIGGY Ref 633512345678";
    api.parse(body, parsed());
    api.parse(second, parsed());
    await captureSms(env, [msg(body, 0), msg(second, 20, "AD-HDFCBK-S")]);
    const id = txns()[0]!["id"] as string;
    const d = transactionDetail(env.db, id)!;
    expect(d.origins).toHaveLength(2);
    expect(d.origins[0]!.message).toMatchObject({ sender: "VM-HDFCBK", bank: "HDFC Bank", text: expect.stringContaining("XX1234") });
    expect(d.origins[1]!.message).toMatchObject({ sender: "AD-HDFCBK-S", text: second });
  });

  it("fills the message of a payment recorded before the text was kept, when the inbox is read once more", async () => {
    api.parse(body, parsed());
    await captureSms(env, [msg(body, 0)]);
    env.db.run("DELETE FROM sms_source");
    const reader = { readInbox: async (since: number) => (Date.parse(iso(0)) > since ? [{ sender: "VM-HDFCBK", body, receivedAtMs: Date.parse(iso(0)) }] : []) };
    let saved: number | null = Date.parse(iso(60));
    const cursor = { get: async () => saved, set: async (ms: number) => void (saved = ms) };
    const r = await syncInbox(env, reader, cursor, START + 3_600_000);
    expect(r.known).toBe(1);
    expect(api.sent).toHaveLength(1);
    expect(env.db.all("SELECT 1 FROM sms_source")).toHaveLength(1);
    expect(saved).toBe(Date.parse(iso(60)));
    const again = await syncInbox(env, reader, cursor, START + 3_600_000);
    expect(again.read).toBe(0);
  });

  it("never shortens a short number or a reference", () => {
    expect(maskAccountNumbers("A/c XX1234 debited, Ref 633512345678, card ending 4321")).toBe("A/c XX1234 debited, Ref 633512345678, card ending 4321");
    expect(maskAccountNumbers("Card no. 4321 5678 9012 3456 used")).toBe("Card no. XX3456 used");
  });
});

describe("the phone reads the message itself (docs/decisions/011)", () => {
  it("records a payment and finds its account without any call to the server", async () => {
    const phone: CaptureEnv = { ...env, api: phoneReadsSms(api) };
    const body = "Rs.250.00 debited from HDFC Bank A/c XX1234 on 01-12-26 to SWIGGY via UPI. Ref 633512345678. Avl bal Rs.9,750.00";
    const report = await captureSms(phone, [msg(body), msg("Rs.100.00 debited from ICICI Bank A/c XX777 on 01-12-26 to ZOMATO", 60, "VM-ICICIB")]);
    expect(report.created).toBe(2);
    expect(api.calls).toEqual([]); // the text never left the phone
    const row = txns()[0]!;
    expect(row).toMatchObject({ amount_paise: 25000, balance_after_paise: 975000 });
    expect(row["account_id"]).not.toBeNull();
    // the unknown ICICI account was added for the owner to keep or delete
    expect(env.db.all("SELECT institution, last4, needs_review FROM accounts WHERE source = 'sms'")).toEqual([
      { institution: "ICICI Bank", last4: "777", needs_review: 1 },
    ]);
  });
});

describe("a debit card is not a credit card (docs/decisions/011)", () => {
  const phone = (): CaptureEnv => ({ ...env, api: phoneReadsSms(api) });
  const card = "Rs 500.00 spent on HDFC Bank Debit Card 9999 at DMART on 01-12-26";
  const accounts = (): unknown[] => env.db.all("SELECT kind, institution, last4 FROM accounts WHERE deleted = 0 ORDER BY kind");

  it("counts the spending on the one bank account of that bank and remembers the card", async () => {
    expect((await captureSms(phone(), [msg(card)])).created).toBe(1);
    expect(accounts()).toEqual([{ kind: "bank", institution: "HDFC Bank", last4: "1234" }]); // no credit card invented
    const bank = env.db.all<{ id: string }>("SELECT id FROM accounts WHERE kind = 'bank'")[0]!.id;
    expect(txns()[0]!["account_id"]).toBe(bank);
    expect(env.db.all("SELECT kind, value, account_id FROM payment_ids WHERE deleted = 0")).toEqual([{ kind: "card", value: "9999", account_id: bank }]);
    // the next card message finds the account through the linked card
    await captureSms(phone(), [msg(card.replace("Rs 500.00", "Rs 90.00"), 60)]);
    expect(txns().map((t) => t["account_id"])).toEqual([bank, bank]);
  });

  it("with two accounts at that bank it makes none up and leaves the payment without an account", async () => {
    await env.engine.upsert("accounts", { kind: "bank", institution: "HDFC Bank", last4: "5555" });
    await captureSms(phone(), [msg(card)]);
    expect(accounts()).toHaveLength(2);
    expect(txns()[0]!["account_id"]).toBeNull();
  });

  it("a credit card message still makes a card account to keep or delete", async () => {
    await captureSms(phone(), [msg("Spent Rs.1,234.00 On HDFC Bank Credit Card 5678 At AMAZON On 2026-12-01:10:22:33 Bal Rs.45,678.00")]);
    expect(accounts()).toContainEqual({ kind: "card", institution: "HDFC Bank", last4: "5678" });
  });
});
