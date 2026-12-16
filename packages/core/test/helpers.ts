import { generateDataKey, fromBase64 } from "../src/crypto/index";
import { migrate } from "../src/db/migrate";
import { openSqlJs } from "../src/db/sqljs";
import type { SqlDb } from "../src/db/types";
import { SyncEngine } from "../src/sync/engine";
import { SyncHttpError } from "../src/sync/http";
import type { PullResult, SyncApi } from "../src/sync/types";

/** The server rules of services/arthashastra/api/routers/sync.py, kept in memory. */
export class FakeServer {
  records: { seq: number; deviceId: string; ciphertext: string }[] = [];
  snapshot: { uptoSeq: number; ciphertext: string } | null = null;
  keys = new Map<string, { first: number; last: number }>();
  private seq = 0;
  /** When set, the next push is stored but the reply is lost (a dropped connection). */
  dropNextReply = false;

  api(): SyncApi {
    return {
      push: async (req) => {
        const earlier = this.keys.get(req.idempotencyKey);
        if (earlier) {
          const seqs = this.records.filter((r) => r.seq >= earlier.first && r.seq <= earlier.last).map((r) => r.seq);
          return { seqs, replayed: true };
        }
        const seqs = req.records.map((c) => {
          this.seq += 1;
          this.records.push({ seq: this.seq, deviceId: req.deviceId, ciphertext: c });
          return this.seq;
        });
        this.keys.set(req.idempotencyKey, { first: Math.min(...seqs), last: Math.max(...seqs) });
        if (this.dropNextReply) {
          this.dropNextReply = false;
          throw new Error("connection lost");
        }
        return { seqs, replayed: false };
      },
      pull: async (since, limit): Promise<PullResult> => {
        const after = this.records.filter((r) => r.seq > since);
        const page = after.slice(0, limit);
        return {
          records: page.map((r) => ({ seq: r.seq, deviceId: r.deviceId, ciphertext: r.ciphertext })),
          nextSeq: page.length ? page[page.length - 1]!.seq : since,
          hasMore: after.length > limit,
          snapshotUpto: this.snapshot?.uptoSeq ?? null,
        };
      },
      putSnapshot: async (uptoSeq, ciphertext) => {
        if (this.snapshot && uptoSeq <= this.snapshot.uptoSeq) throw new SyncHttpError(409, "newer snapshot");
        if (uptoSeq > this.seq) throw new SyncHttpError(409, "ahead");
        this.snapshot = { uptoSeq, ciphertext };
        this.records = this.records.filter((r) => r.seq > uptoSeq);
      },
      getSnapshot: async () => this.snapshot,
    };
  }

  /** What the server holds, decoded from base64 (still ciphertext). */
  async stored(): Promise<Uint8Array[]> {
    const all = this.records.map((r) => r.ciphertext);
    if (this.snapshot) all.push(this.snapshot.ciphertext);
    return Promise.all(all.map((c) => fromBase64(c)));
  }
}

export const USER = "user-0001";

export async function device(
  server: FakeServer,
  dk: Uint8Array,
  deviceId: string,
  now: () => number,
  extra: Partial<ConstructorParameters<typeof SyncEngine>[0]> = {},
): Promise<{ db: SqlDb; engine: SyncEngine }> {
  const db = await openSqlJs();
  migrate(db);
  const engine = new SyncEngine({ db, dk, userId: USER, deviceId, api: server.api(), now, ...extra });
  return { db, engine };
}

export const newKey = generateDataKey;

export function txn(over: Record<string, string | number | null> = {}): Record<string, string | number | null> {
  return {
    account_id: "acc-1",
    occurred_at: "2026-12-01T10:00:00+05:30",
    amount_paise: 49900,
    direction: "debit",
    source: "sms",
    source_hash: "h-" + Math.random().toString(36).slice(2),
    ...over,
  };
}
