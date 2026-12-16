import type { PullResult, SyncApi } from "./types";

export class SyncHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

/** /sync/* over HTTP. getToken returns the current access token (refreshing it if needed). */
export function httpSyncApi(fetchFn: FetchLike, baseUrl: string, getToken: () => Promise<string>): SyncApi {
  async function call<T>(method: string, path: string, body?: unknown, allow404 = false): Promise<T | null> {
    const headers: Record<string, string> = { Authorization: `Bearer ${await getToken()}` };
    const init: { method: string; headers: Record<string, string>; body?: string } = { method, headers };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }
    const res = await fetchFn(`${baseUrl}/api/v1/sync${path}`, init);
    if (allow404 && res.status === 404) return null;
    if (!res.ok) throw new SyncHttpError(res.status, `sync ${path} failed with ${res.status}`);
    if (res.status === 204) return null;
    return (await res.json()) as T;
  }
  return {
    async push(req) {
      const out = await call<{ seqs: number[]; replayed: boolean }>("POST", "/push", {
        device_id: req.deviceId,
        idempotency_key: req.idempotencyKey,
        records: req.records,
      });
      return out!;
    },
    async pull(since, limit) {
      const out = await call<{
        records: { seq: number; device_id: string | null; ciphertext: string }[];
        next_seq: number;
        has_more: boolean;
        snapshot_upto: number | null;
      }>("GET", `/pull?since=${since}&limit=${limit}`);
      const r = out!;
      const result: PullResult = {
        records: r.records.map((x) => ({ seq: x.seq, deviceId: x.device_id, ciphertext: x.ciphertext })),
        nextSeq: r.next_seq,
        hasMore: r.has_more,
        snapshotUpto: r.snapshot_upto,
      };
      return result;
    },
    async putSnapshot(uptoSeq, ciphertext) {
      await call("PUT", "/snapshot", { upto_seq: uptoSeq, ciphertext });
    },
    async getSnapshot() {
      const out = await call<{ upto_seq: number; ciphertext: string }>("GET", "/snapshot", undefined, true);
      return out ? { uptoSeq: out.upto_seq, ciphertext: out.ciphertext } : null;
    },
  };
}
