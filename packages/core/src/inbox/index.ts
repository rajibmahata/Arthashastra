// The inbox (M13, docs/12): bank SMS an iPhone Shortcut forwarded to the server. The server parsed each one,
// sealed the result to this user's inbox key and kept only the sealed bytes. A device collects them here,
// opens them with the key derived from the Data Key, and records them like any other SMS. Money is integer paise.
import { fromBase64, inboxKeyPair, openInbox, toBase64, type InboxKeyPair } from "../crypto/index";
import type { SqlDb } from "../db/types";
import type { SyncEngine } from "../sync/engine";
import { isKnown, maskAccountNumbers } from "../agents/capture";
import { recordParsed } from "../agents/ledger";
import type { ParsedTxn } from "../agents/process-api";

export const MODULE = "inbox" as const;

export interface InboxItem {
  id: string;
  created_at: string;
  ciphertext: string;
}

export interface InboxApi {
  putKey(publicKeyBase64: string): Promise<void>;
  list(limit: number): Promise<{ items: InboxItem[]; more: boolean }>;
  ack(ids: string[]): Promise<number>;
}

export interface InboxEnv {
  db: SqlDb;
  engine: SyncEngine;
  api: InboxApi;
  dk: Uint8Array;
}

export interface InboxReport {
  created: number;
  merged: number;
  /** Already on this device (the same message, or the phone read it itself). */
  known: number;
  /** Sealed whole because the server could not read it; kept on this device for a retry. */
  failed: number;
  /** Could not be opened or understood; removed so they do not block the queue. */
  unreadable: number;
}

export const emptyInboxReport = (): InboxReport => ({ created: 0, merged: 0, known: 0, failed: 0, unreadable: 0 });

type Payload =
  | { v: 1; kind: "parsed"; source_hash: string; header: string | null; transaction: ParsedTxn }
  | { v: 1; kind: "failed"; source_hash: string; sender: string; body: string; received_at: string; reason: string };

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null;

/** Checks the shape of a decrypted payload; anything else is unreadable. */
export function parsePayload(raw: unknown): Payload | null {
  if (!isObject(raw) || raw["v"] !== 1 || typeof raw["source_hash"] !== "string") return null;
  if (raw["kind"] === "parsed") {
    const t = raw["transaction"];
    if (!isObject(t) || !Number.isInteger(t["amount_paise"]) || (t["direction"] !== "debit" && t["direction"] !== "credit") || typeof t["occurred_at"] !== "string") return null;
    return { v: 1, kind: "parsed", source_hash: raw["source_hash"], header: typeof raw["header"] === "string" ? raw["header"] : null, transaction: t as unknown as ParsedTxn };
  }
  if (raw["kind"] === "failed" && typeof raw["sender"] === "string" && typeof raw["body"] === "string" && typeof raw["received_at"] === "string") {
    return { v: 1, kind: "failed", source_hash: raw["source_hash"], sender: raw["sender"], body: raw["body"], received_at: raw["received_at"], reason: typeof raw["reason"] === "string" ? raw["reason"] : "unknown" };
  }
  return null;
}

/** Tells the server this user's inbox public key (it is public by design). Safe to repeat. */
export async function registerInboxKey(api: InboxApi, dk: Uint8Array): Promise<void> {
  await api.putKey(await toBase64((await inboxKeyPair(dk)).publicKey));
}

async function apply(env: InboxEnv, p: Payload, report: InboxReport): Promise<void> {
  if (isKnown(env.db, p.source_hash)) {
    report.known += 1;
    return;
  }
  if (p.kind === "parsed") {
    const out = await recordParsed(env, p.transaction, { source: "shortcut", sourceHash: p.source_hash, header: p.header });
    if (out.created) report.created += 1;
    else report.merged += 1;
    return;
  }
  // Same as a failed SMS on Android: the text stays on this device only, for a retry after a parser update.
  env.db.run(
    `INSERT INTO sms_log (source_hash, status, reason, sender, body, received_at) VALUES (?, 'failed', ?, ?, ?, ?)
     ON CONFLICT(source_hash) DO UPDATE SET reason = excluded.reason, attempts = attempts + 1`,
    [p.source_hash, p.reason, p.sender, maskAccountNumbers(p.body), new Date(p.received_at).toISOString()],
  );
  report.failed += 1;
}

/** Collect, open and record what is waiting, then tell the server it can forget it. Repeating it changes nothing (AC2.2 style). */
export async function pullInbox(env: InboxEnv, pageSize = 100): Promise<InboxReport> {
  const report = emptyInboxReport();
  const keys: InboxKeyPair = await inboxKeyPair(env.dk);
  for (;;) {
    const page = await env.api.list(pageSize);
    if (page.items.length === 0) break;
    const done: string[] = [];
    for (const item of page.items) {
      let payload: Payload | null = null;
      try {
        payload = parsePayload(JSON.parse(new TextDecoder().decode(await openInbox(await fromBase64(item.ciphertext), keys))));
      } catch {
        payload = null;
      }
      if (payload === null) {
        report.unreadable += 1;
        done.push(item.id);
        continue;
      }
      await apply(env, payload, report); // a failure here leaves the item for the next time
      done.push(item.id);
    }
    await env.api.ack(done);
    if (!page.more) break;
  }
  return report;
}

type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export function httpInboxApi(fetchFn: FetchLike, baseUrl: string, getToken: () => Promise<string>): InboxApi {
  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetchFn(`${baseUrl}/api/v1${path}`, {
      method,
      headers: { Authorization: `Bearer ${await getToken()}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!res.ok) throw new Error(`${path} failed with ${res.status}`);
    return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
  }
  return {
    putKey: (public_key) => call<void>("PUT", "/inbox/key", { public_key }),
    list: (limit) => call("GET", `/inbox?limit=${limit}`),
    ack: async (ids) => (ids.length === 0 ? 0 : (await call<{ removed: number }>("POST", "/inbox/ack", { ids })).removed),
  };
}
