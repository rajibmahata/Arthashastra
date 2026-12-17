import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { sourceHash } from "../src/agents/capture";
import type { ParsedTxn } from "../src/agents/process-api";
import { fromBase64, inboxKeyPair, openInbox, ready, toBase64, VERSION } from "../src/crypto/index";
import { parsePayload, pullInbox, registerInboxKey, type InboxApi, type InboxEnv, type InboxItem } from "../src/inbox/index";
import { FakeServer, device, newKey } from "./helpers";

const START = Date.parse("2026-12-01T10:00:00+05:30");
// The same vector is asserted in services/tests/integration/test_shortcut_inbox.py: the phone and the
// server must compute one hash for one SMS, or a message could be counted twice.
const SMS = {
  sender: "VM-HDFCBK",
  receivedAt: "2026-12-01T10:15:30+05:30",
  body: "Rs.250.00 debited from A/c XX1234 on 01-12-26 to VPA swiggy@ybl (UPI Ref No 633512345678). Avl Bal Rs.12,345.67. Not you? Call 18002586161",
};
const SOURCE_HASH = "27de7a5b8d99704704251d8fc2fed69bc43da87e3600e54e406ab899ac963a7b";

const txn: ParsedTxn = {
  amount_paise: 25000,
  direction: "debit",
  mode: "upi",
  account_last4: "1234",
  account_kind: "bank",
  counterparty_raw: "swiggy@ybl",
  ref_no: "633512345678",
  balance_after_paise: 1234567,
  occurred_at: "2026-12-01T10:15:30+05:30",
  codes: ["UPI"],
};

/** What the server keeps: sealed bytes. It also seals like the server does (PyNaCl SealedBox == crypto_box_seal). */
class FakeInbox implements InboxApi {
  publicKey: string | null = null;
  items: InboxItem[] = [];
  acked: string[] = [];
  private n = 0;
  async putKey(k: string): Promise<void> {
    this.publicKey = k;
  }
  async list(limit: number): Promise<{ items: InboxItem[]; more: boolean }> {
    return { items: this.items.slice(0, limit), more: this.items.length > limit };
  }
  async ack(ids: string[]): Promise<number> {
    this.acked.push(...ids);
    const before = this.items.length;
    this.items = this.items.filter((i) => !ids.includes(i.id));
    return before - this.items.length;
  }
  async seal(dk: Uint8Array, payload: unknown): Promise<void> {
    const s = await ready();
    const keys = await inboxKeyPair(dk);
    const sealed = s.crypto_box_seal(new TextEncoder().encode(JSON.stringify(payload)), keys.publicKey);
    this.items.push({ id: `item-${(this.n += 1)}`, created_at: new Date(START).toISOString(), ciphertext: await toBase64(Uint8Array.from([VERSION, ...sealed])) });
  }
}

let env: InboxEnv;
let api: FakeInbox;
let dk: Uint8Array;

const parsedPayload = (over: Record<string, unknown> = {}) => ({ v: 1, kind: "parsed", source_hash: SOURCE_HASH, header: "HDFCBK", transaction: txn, ...over });
const rows = (): Record<string, unknown>[] => env.db.all("SELECT * FROM transactions WHERE deleted = 0");

beforeEach(async () => {
  dk = await newKey();
  const d = await device(new FakeServer(), dk, "dev-a", () => START);
  api = new FakeInbox();
  env = { db: d.db, engine: d.engine, api, dk };
  await d.engine.upsert("accounts", { kind: "bank", institution: "HDFC Bank", last4: "1234" });
});

describe("hash agreement with the server", () => {
  it("one SMS gives one source hash on the phone and on the server", async () => {
    expect(await sourceHash({ sender: SMS.sender, receivedAt: SMS.receivedAt, body: SMS.body })).toBe(SOURCE_HASH);
  });
});

describe("sealed by the server code (cross language)", () => {
  it("opens what the Python server sealed and reads the payload", async () => {
    const vec = JSON.parse(readFileSync(new URL("../../../fixtures/inbox-seal-vector.json", import.meta.url), "utf8"));
    const keys = { publicKey: await fromBase64(vec.public_key_b64), privateKey: await fromBase64(vec.private_key_b64) };
    const plain = JSON.parse(new TextDecoder().decode(await openInbox(await fromBase64(vec.ciphertext_b64), keys)));
    expect(plain).toEqual(vec.payload);
    const p = parsePayload(plain);
    expect(p?.kind).toBe("parsed");
    expect(p?.source_hash).toBe(SOURCE_HASH);
    if (p?.kind === "parsed") expect(p.transaction).toMatchObject({ amount_paise: 25000, counterparty_raw: "swiggy@ybl" });
  });
});

describe("inbox key", () => {
  it("every device of the user derives the same key pair, and another user gets another one", async () => {
    const a = await inboxKeyPair(dk);
    const b = await inboxKeyPair(dk);
    expect(Array.from(a.publicKey)).toEqual(Array.from(b.publicKey));
    expect(Array.from((await inboxKeyPair(await newKey())).publicKey)).not.toEqual(Array.from(a.publicKey));
    expect(a.publicKey).toHaveLength(32);
  });

  it("registers only the public key", async () => {
    await registerInboxKey(api, dk);
    const keys = await inboxKeyPair(dk);
    expect(api.publicKey).toBe(await toBase64(keys.publicKey));
    expect(api.publicKey).not.toBe(await toBase64(keys.privateKey));
  });
});

describe("pull the inbox (M13)", () => {
  it("records a forwarded transaction with its source, then acknowledges it", async () => {
    await api.seal(dk, parsedPayload());
    const r = await pullInbox(env);
    expect(r).toMatchObject({ created: 1, known: 0, failed: 0, unreadable: 0 });
    const t = rows();
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ amount_paise: 25000, direction: "debit", source: "shortcut", source_hash: SOURCE_HASH });
    expect(api.acked).toEqual(["item-1"]);
    expect(api.items).toHaveLength(0);
  });

  it("is idempotent: the same message twice, or the phone read it first, adds nothing", async () => {
    await api.seal(dk, parsedPayload());
    await api.seal(dk, parsedPayload());
    expect((await pullInbox(env)).created).toBe(1);
    expect((await pullInbox(env)).created).toBe(0);
    await api.seal(dk, parsedPayload());
    const again = await pullInbox(env);
    expect(again).toMatchObject({ created: 0, known: 1 });
    expect(rows()).toHaveLength(1);
  });

  it("keeps a message the server could not read on this device for a retry", async () => {
    await api.seal(dk, { v: 1, kind: "failed", source_hash: "h-failed", sender: "VM-HDFCBK", body: "Rs 500 debited from your account", received_at: "2026-12-01T09:00:00+05:30", reason: "no_account" });
    const r = await pullInbox(env);
    expect(r.failed).toBe(1);
    expect(env.db.all("SELECT status, reason, body FROM sms_log WHERE source_hash = 'h-failed'")).toEqual([{ status: "failed", reason: "no_account", body: "Rs 500 debited from your account" }]);
    expect(rows()).toHaveLength(0);
  });

  it("drops what cannot be opened or understood, so it never blocks the queue", async () => {
    await api.seal(await newKey(), parsedPayload()); // sealed to someone else
    await api.seal(dk, { v: 2, kind: "parsed" });
    await api.seal(dk, parsedPayload({ transaction: { ...txn, amount_paise: 12.5 } }));
    await api.seal(dk, parsedPayload({ source_hash: "h-good", transaction: { ...txn, ref_no: "999" } }));
    const r = await pullInbox(env);
    expect(r.unreadable).toBe(3);
    expect(r.created).toBe(1);
    expect(api.items).toHaveLength(0);
  });

  it("collects more than one page", async () => {
    for (let i = 0; i < 5; i++) await api.seal(dk, parsedPayload({ source_hash: `h${i}`, transaction: { ...txn, amount_paise: 1000 + i, ref_no: `r${i}`, occurred_at: new Date(START + i * 3600_000).toISOString() } }));
    const r = await pullInbox(env, 2);
    expect(r.created).toBe(5);
    expect(api.items).toHaveLength(0);
  });

  it("an empty inbox changes nothing", async () => {
    expect(await pullInbox(env)).toMatchObject({ created: 0, merged: 0, known: 0, failed: 0, unreadable: 0 });
  });
});
