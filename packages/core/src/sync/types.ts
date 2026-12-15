import type { Row } from "../db/types";

export interface ChangeRecord {
  id: string;
  table: string;
  row_id: string;
  op: "upsert" | "delete";
  /** The whole row. A delete carries the row with deleted = 1 (a tombstone). */
  row: Row;
  hlc: string;
  device_id: string;
}

export interface PulledRecord {
  seq: number;
  deviceId: string | null;
  ciphertext: string;
}

export interface PullResult {
  records: PulledRecord[];
  nextSeq: number;
  hasMore: boolean;
  snapshotUpto: number | null;
}

/** The server as the engine sees it. Tests use an in-memory copy of the same rules. */
export interface SyncApi {
  push(req: {
    deviceId: string;
    idempotencyKey: string;
    records: string[];
  }): Promise<{ seqs: number[]; replayed: boolean }>;
  pull(since: number, limit: number): Promise<PullResult>;
  putSnapshot(uptoSeq: number, ciphertext: string): Promise<void>;
  getSnapshot(): Promise<{ uptoSeq: number; ciphertext: string } | null>;
}
