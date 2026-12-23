import { beforeEach, describe, expect, it } from "vitest";
import {
  captureSms,
  httpProcessApi,
  deleteAccount,
  ensureCategories,
  pairOwnMoves,
  importStatement,
  NeedAccount,
  AccountMismatch,
  ProcessHttpError,
  reconcileReport,
  type ParsedTxn,
  type ProcessApi,
  type SmsIn,
  type SmsResult,
  type StatementLineIn,
  type StatementRequest,
  type StatementResult,
} from "../src/agents/index";
import { FakeServer, device, newKey } from "./helpers";

const START = Date.parse("2026-12-01T10:00:00+05:30");
const iso = (seconds: number): string => new Date(START + seconds * 1000).toISOString();
const NOON = "2026-12-01T12:00:00+05:30";

function line(over: Partial<StatementLineIn> = {}): StatementLineIn {
  return {
    index: 0,
    occurred_at: NOON,
    narration: "UPI/P2M/633512345678/SWIGGY",
    amount_paise: 25000,
    direction: "debit",
    balance_after_paise: null,
    ref_no: "633512345678",
    mode: "upi",
    counterparty_raw: "SWIGGY",
    codes: ["UPI"],
    ...over,
  };
}

class Fake implements ProcessApi {
  lines: StatementLineIn[] = [];
  hint: StatementResult["account_hint"] = undefined;
  others = { other_sections: 0, other_lines: 0 };
  smsAnswers = new Map<string, ParsedTxn>();
  requests: StatementRequest[] = [];
  async sms(messages: SmsIn[]): Promise<SmsResult[]> {
    return messages.map((m, index) => ({
      index,
      status: "parsed" as const,
      reason: null,
      transaction: this.smsAnswers.get(m.body) ?? null,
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
  async statement(req: StatementRequest): Promise<StatementResult> {
    this.requests.push(req);
    const days = this.lines.map((l) => l.occurred_at.slice(0, 10)).sort();
    return { ...(this.hint ? { account_hint: this.hint } : {}), lines: this.lines, period_from: days[0]!, period_to: days[days.length - 1]!, ...this.others };
  }
}

const sms = (over: Partial<ParsedTxn> = {}): ParsedTxn => ({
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
});

const FILE = { file: new Blob(["x"]), filename: "a.csv", passwordProtected: false };
let api: Fake;
let env: { db: Awaited<ReturnType<typeof device>>["db"]; engine: Awaited<ReturnType<typeof device>>["engine"]; api: Fake };
let account: string;
let server: FakeServer;
let dk: Uint8Array;

const txns = (): Record<string, unknown>[] => env.db.all("SELECT * FROM transactions WHERE deleted = 0 ORDER BY occurred_at, id");
const srcs = (id: unknown): string[] =>
  env.db.all<{ source: string }>("SELECT source FROM transaction_sources WHERE deleted = 0 AND transaction_id = ?", [id as string]).map((r) => r.source).sort();
const msg = (body: string, seconds = 0) => ({ sender: "VM-HDFCBK", body, receivedAt: iso(seconds) });

beforeEach(async () => {
  server = new FakeServer();
  dk = await newKey();
  const d = await device(server, dk, "dev-a", () => START);
  api = new Fake();
  env = { db: d.db, engine: d.engine, api };
  account = await d.engine.upsert("accounts", { kind: "bank", institution: "HDFC Bank", last4: "1234" });
});

describe("importing a statement", () => {
  it("tells you when the file held other accounts, and only the main one is recorded", async () => {
    api.lines = [line()];
    api.others = { other_sections: 1, other_lines: 2 };
    const r = await importStatement(env, account, FILE);
    expect(r).toMatchObject({ lines: 1, created: 1, otherAccounts: 1, otherLines: 2 });
    expect(txns()).toHaveLength(1);
  });

  it("an older server that sends no count means none", async () => {
    api.lines = [line()];
    const r = await importStatement(env, account, FILE);
    expect(r).toMatchObject({ otherAccounts: 0, otherLines: 0 });
  });

  it("records each line once; the same statement again adds nothing (AC2.2 style idempotency)", async () => {
    api.lines = [line(), line({ index: 1, narration: "NEFT CR ACME SALARY", amount_paise: 8500000, direction: "credit", ref_no: "HDFCN1", mode: "neft", counterparty_raw: "ACME", occurred_at: "2026-12-02T12:00:00+05:30" })];
    const first = await importStatement(env, account, FILE);
    expect(first).toMatchObject({ lines: 2, created: 2, known: 0, periodFrom: "2026-12-01", periodTo: "2026-12-02" });
    const again = await importStatement(env, account, FILE);
    expect(again).toMatchObject({ known: 2, created: 0 });
    expect(txns()).toHaveLength(2);
    expect(txns()[0]).toMatchObject({ source: "statement", account_id: account });
  });

  it("two equal lines both count, and the repeat adds none", async () => {
    api.lines = [line({ ref_no: null, narration: "POS DMART" }), line({ index: 1, ref_no: null, narration: "POS DMART" })];
    await importStatement(env, account, FILE);
    await importStatement(env, account, FILE);
    expect(txns()).toHaveLength(2);
  });

  it("two lines with one reference are two payments", async () => {
    api.lines = [line(), line({ index: 1 })];
    await importStatement(env, account, FILE);
    expect(txns()).toHaveLength(2);
  });
});

describe("statement and SMS of one payment", () => {
  it("AC6.1: UPI SMS, bank SMS and the statement line are one transaction with three sources", async () => {
    api.smsAnswers.set("upi", sms());
    api.smsAnswers.set("bank", sms({ ref_no: null, balance_after_paise: 90000, occurred_at: iso(60), mode: "other", codes: [] }));
    await captureSms(env, [msg("upi"), msg("bank", 60)]);
    api.lines = [line({ balance_after_paise: 90000 })];
    const r = await importStatement(env, account, FILE);
    expect(r.merged).toBe(1);
    const all = txns();
    expect(all).toHaveLength(1);
    expect(srcs(all[0]!["id"])).toEqual(["sms", "sms", "statement"]);
    // the SMS has the real time of day
    expect(all[0]!["occurred_at"]).toBe(iso(0));
  });

  it("an SMS that arrives after the statement joins the line (no reference to match)", async () => {
    api.lines = [line({ ref_no: null, narration: "POS DMART", counterparty_raw: "DMART", mode: "card" })];
    await importStatement(env, account, FILE);
    api.smsAnswers.set("late", sms({ ref_no: null, counterparty_raw: "DMART", mode: "card", occurred_at: iso(3600) }));
    await captureSms(env, [msg("late", 3600)]);
    const all = txns();
    expect(all).toHaveLength(1);
    expect(srcs(all[0]!["id"])).toEqual(["sms", "statement"]);
    expect(all[0]!["occurred_at"]).toBe(iso(3600));
  });

  it("does not guess when two SMS fit one line", async () => {
    api.smsAnswers.set("a", sms({ ref_no: "111111111111", occurred_at: iso(0) }));
    api.smsAnswers.set("b", sms({ ref_no: "222222222222", occurred_at: iso(7200) }));
    await captureSms(env, [msg("a"), msg("b", 7200)]);
    api.lines = [line({ ref_no: null })];
    await importStatement(env, account, FILE);
    expect(txns()).toHaveLength(3);
  });

  it("a line the user already labelled joins its message and keeps the label", async () => {
    api.lines = [line({ ref_no: null })];
    await importStatement(env, account, FILE);
    await env.engine.upsert("transactions", { id: txns()[0]!["id"] as string, status: "confirmed", category_id: "cat-food", label_source: "user" });
    api.smsAnswers.set("s", sms({ ref_no: null }));
    await captureSms(env, [msg("s")]);
    // Two rows here counted one payment twice (CR-063).
    expect(txns()).toHaveLength(1);
    expect(txns()[0]).toMatchObject({ status: "confirmed", category_id: "cat-food", label_source: "user", occurred_at: iso(0) });
    expect(srcs(txns()[0]!["id"])).toEqual(["sms", "statement"]);
  });
});

describe("reconcile report (AC8.2)", () => {
  it("lists lines only one side knows; SMS only on days a statement covers", async () => {
    api.smsAnswers.set("known", sms());
    api.smsAnswers.set("sms only in period", sms({ ref_no: "999999999999", amount_paise: 77700, occurred_at: iso(7200) }));
    api.smsAnswers.set("sms after period", sms({ ref_no: "888888888888", amount_paise: 66600, occurred_at: "2026-12-20T10:00:00+05:30" }));
    await captureSms(env, [msg("known"), msg("sms only in period", 7200), msg("sms after period", 19 * 86400)]);
    api.lines = [line(), line({ index: 1, ref_no: "555555555555", amount_paise: 12300, narration: "UPI/X/555555555555/ZOMATO", counterparty_raw: "ZOMATO" })];
    await importStatement(env, account, FILE);
    const r = reconcileReport(env);
    expect(r.statementOnly.map((x) => x.amountPaise)).toEqual([12300]);
    expect(r.smsOnly.map((x) => x.amountPaise)).toEqual([77700]);
  });
});

describe("http client", () => {
  const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });

  it("sends the password only when the file is protected, and turns a problem into a code", async () => {
    const sent: FormData[] = [];
    let reply: { ok: boolean; status: number; json(): Promise<unknown> } = ok({ lines: [], period_from: "a", period_to: "b" });
    const client = httpProcessApi(
      async (_u, init) => {
        sent.push(init.body as FormData);
        return reply;
      },
      "https://x",
      async () => "tok",
    );
    await client.statement({ file: new Blob(["x"]), filename: "a.pdf", passwordProtected: true, password: "pw 1", card: true });
    await client.statement({ file: new Blob(["x"]), filename: "a.pdf", passwordProtected: false, password: "ignored" });
    expect(sent[0]!.get("password")).toBe("pw 1");
    expect(sent[0]!.get("password_protected")).toBe("true");
    expect(sent[0]!.get("card")).toBe("true");
    expect(sent[1]!.get("password")).toBeNull();
    reply = { ok: false, status: 422, json: async () => ({ type: "urn:arthashastra:problem:wrong-password" }) };
    await expect(client.statement({ file: new Blob(["x"]), filename: "a.pdf", passwordProtected: true, password: "p" })).rejects.toMatchObject({
      status: 422,
      code: "wrong-password",
    });
    expect(ProcessHttpError).toBeDefined();
  });
});

describe("privacy", () => {
  it("the server never sees statement text in sync records", async () => {
    api.lines = [line({ narration: "UPI/SECRETSHOP/ONLY ON THIS PHONE", counterparty_raw: "SECRETSHOP" })];
    await importStatement(env, account, FILE);
    await env.engine.sync();
    const text = (await server.stored()).map((b) => Buffer.from(b).toString("latin1")).join("");
    expect(text).not.toContain("SECRETSHOP");
  });
});

describe("file upload from raw bytes (Android cannot make a Blob from bytes)", () => {
  it("sends a multipart body that carries the bytes, the filename and the fields", async () => {
    const { buildMultipart } = await import("../src/agents/process-api");
    const bytes = Uint8Array.from([0, 1, 2, 255, 13, 10, 45, 45]); // includes CR LF and dashes
    const m = buildMultipart(bytes, 'a "b".pdf', { password_protected: "true", password: "pw é 1" });
    const text = Array.from(m.body, (b) => String.fromCharCode(b)).join("");
    const boundary = /boundary=(.+)$/.exec(m.contentType)![1]!;
    expect(text.startsWith(`--${boundary}\r\n`)).toBe(true);
    expect(text.endsWith(`\r\n--${boundary}--\r\n`)).toBe(true);
    expect(text).toContain('name="password_protected"\r\n\r\ntrue');
    expect(text).toContain('filename="a _b_.pdf"');
    const start = text.indexOf("\r\n\r\n", text.indexOf('name="file"')) + 4;
    expect(Array.from(m.body.slice(start, start + bytes.length))).toEqual(Array.from(bytes));
  });

  it("the client sends raw bytes as multipart with the right header and no Blob", async () => {
    let seen: { headers: Record<string, string>; body: unknown } | null = null;
    const client = httpProcessApi(
      (async (_u: string, init: { headers: Record<string, string>; body?: unknown }) => {
        seen = { headers: init.headers, body: init.body };
        return { ok: true, status: 200, json: async () => ({}) };
      }) as never,
      "http://x",
      async () => "tok",
    );
    await client.cas({ file: Uint8Array.from([37, 80, 68, 70]), filename: "cas.pdf", passwordProtected: true, password: "p" });
    expect(seen!.body).toBeInstanceOf(Uint8Array);
    expect(seen!.headers["Content-Type"]).toMatch(/^multipart\/form-data; boundary=/);
    expect(seen!.headers["Authorization"]).toBe("Bearer tok");
    const text = Array.from(seen!.body as Uint8Array, (b) => String.fromCharCode(b)).join("");
    expect(text).toContain('name="password"\r\n\r\np');
  });
});

describe("the account comes from the statement (CR-028)", () => {
  const accounts = (): Record<string, unknown>[] => env.db.all("SELECT * FROM accounts WHERE deleted = 0 ORDER BY id");

  it("uses the account the header names, without asking", async () => {
    api.lines = [line()];
    api.hint = { bank: "HDFC Bank", last4: "1234", kind: "bank" };
    const r = await importStatement(env, null, FILE);
    expect(r).toMatchObject({ accountId: account, accountAdded: false, created: 1 });
    expect(accounts()).toHaveLength(1);
  });

  it("adds the account for the owner to keep or delete when it is new", async () => {
    api.lines = [line()];
    api.hint = { bank: "Kotak Mahindra Bank", last4: "7890", kind: "bank" };
    const r = await importStatement(env, null, FILE);
    expect(r.accountAdded).toBe(true);
    const added = accounts().find((a) => a["id"] === r.accountId)!;
    expect(added).toMatchObject({ institution: "Kotak Mahindra Bank", last4: "7890", kind: "bank", source: "statement", needs_review: 1 });
    expect(txns()[0]).toMatchObject({ account_id: r.accountId });
    // the same statement again reuses it and adds nothing
    const again = await importStatement(env, null, FILE);
    expect(again).toMatchObject({ accountId: r.accountId, accountAdded: false, known: 1, created: 0 });
    expect(accounts()).toHaveLength(2);
  });

  it("a card statement makes a card account", async () => {
    api.lines = [line()];
    api.hint = { bank: "SBI Card", last4: "1122", kind: "card" };
    const r = await importStatement(env, null, FILE);
    expect(accounts().find((a) => a["id"] === r.accountId)).toMatchObject({ kind: "card", institution: "SBI Card" });
  });

  it("asks the owner when the header does not say, and records nothing", async () => {
    api.lines = [line()];
    api.hint = { bank: null, last4: null, kind: "bank" };
    await expect(importStatement(env, null, FILE)).rejects.toBeInstanceOf(NeedAccount);
    api.hint = undefined; // an older server
    await expect(importStatement(env, null, FILE)).rejects.toBeInstanceOf(NeedAccount);
    expect(txns()).toHaveLength(0);
  });

  it("does not add an account the owner deleted before", async () => {
    api.lines = [line()];
    api.hint = { bank: "Kotak Mahindra Bank", last4: "7890", kind: "bank" };
    const first = await importStatement(env, null, FILE);
    await deleteAccount(env, first.accountId);
    await expect(importStatement(env, null, FILE)).rejects.toBeInstanceOf(NeedAccount);
  });

  it("only the last 4 digits are used when the bank is not named and one account matches", async () => {
    api.lines = [line()];
    api.hint = { bank: null, last4: "1234", kind: "bank" };
    expect((await importStatement(env, null, FILE)).accountId).toBe(account);
  });

  it("two accounts that fit are not guessed between", async () => {
    await env.engine.upsert("accounts", { kind: "bank", institution: "HDFC Bank", last4: "1234" });
    api.lines = [line()];
    api.hint = { bank: "HDFC Bank", last4: "1234", kind: "bank" };
    await expect(importStatement(env, null, FILE)).rejects.toBeInstanceOf(NeedAccount);
  });

  it("a chosen account that the header contradicts needs a yes", async () => {
    api.lines = [line()];
    api.hint = { bank: "HDFC Bank", last4: "9999", kind: "bank" };
    await expect(importStatement(env, account, FILE)).rejects.toBeInstanceOf(AccountMismatch);
    expect(txns()).toHaveLength(0);
    const r = await importStatement(env, account, FILE, { confirmMismatch: true });
    expect(r).toMatchObject({ accountId: account, created: 1 });
  });

  it("a chosen account with no header is used as before", async () => {
    api.lines = [line()];
    expect((await importStatement(env, account, FILE)).created).toBe(1);
  });

  it("a move between two accounts found from two statements is balance management, not spending", async () => {
    await ensureCategories({ db: env.db, engine: env.engine });
    api.hint = { bank: "HDFC Bank", last4: "1234", kind: "bank" };
    api.lines = [line({ ref_no: "R1", narration: "IMPS TO ACCOUNT 7890", counterparty_raw: null, amount_paise: 500000 })];
    await importStatement(env, null, FILE);
    api.hint = { bank: "Kotak Mahindra Bank", last4: "7890", kind: "bank" };
    api.lines = [line({ ref_no: "R2", narration: "IMPS FROM ACCOUNT 1234", counterparty_raw: null, amount_paise: 500000, direction: "credit", occurred_at: "2026-12-01T12:05:00+05:30" })];
    await importStatement(env, null, FILE);
    expect((await pairOwnMoves(env)).paired).toBe(1);
    const flows = txns().map((t) => t["flow_type"]);
    expect(flows).toEqual(["own_move", "own_move"]);
  });

  it("an account added by hand with only the bank name is the one, and gets the digits", async () => {
    const byHand = await env.engine.upsert("accounts", { kind: "bank", institution: "Kotak Mahindra Bank" });
    api.lines = [line()];
    api.hint = { bank: "Kotak", last4: "7890", kind: "bank" };
    const r = await importStatement(env, null, FILE);
    expect(r).toMatchObject({ accountId: byHand, accountAdded: false });
    expect(accounts().find((a) => a["id"] === byHand)).toMatchObject({ last4: "7890" });
  });

  it("a second account of the same bank with other digits is a new account", async () => {
    api.lines = [line()];
    api.hint = { bank: "HDFC Bank", last4: "5555", kind: "bank" };
    const r = await importStatement(env, null, FILE);
    expect(r.accountAdded).toBe(true);
    expect(r.accountId).not.toBe(account);
  });

  it("bank names match loosely but a card is not its bank", async () => {
    const { sameBank } = await import("../src/agents/statement");
    expect(sameBank("Kotak", "Kotak Mahindra Bank")).toBe(true);
    expect(sameBank("HDFC", "HDFC Bank")).toBe(true);
    expect(sameBank("SBI", "SBI Card")).toBe(false);
    expect(sameBank("HDFC Bank", "ICICI Bank")).toBe(false);
    expect(sameBank("Paytm", "Paytm Payments Bank")).toBe(false);
  });
});
