// Sync engine (docs/12 section 5): outbox, push, pull, HLC last-writer-wins, tombstones, snapshots.
// Records are encrypted with the Data Key before they leave this module. The server only ever
// sees ciphertext, user, device, size and time.
import { fromBase64, lock, toBase64, unlock } from "../crypto/index";
import { isSyncedTable, SYNCED_TABLES } from "../db/schema";
import { uuid7 } from "../db/ids";
import type { Row, SqlDb, SqlValue } from "../db/types";
import { compareHlc, HlcClock } from "./hlc";
import { SyncHttpError } from "./http";
import type { ChangeRecord, SyncApi } from "./types";

const enc = new TextEncoder();
const dec = new TextDecoder();

export const SNAPSHOT_EVERY_RECORDS = 5000;
export const SNAPSHOT_MAX_AGE_DAYS = 30;
/** Stands for this device and user while they are not known yet (never connected). Changes sealed under it are sealed
 * again before they are sent, because no other device could open them. */
export const LOCAL_ID = "local";
const ID_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

export const recordAd = (userId: string, deviceId: string): Uint8Array =>
  enc.encode(`arthashastra:sync:v1:${userId}:${deviceId}`);
export const snapshotAd = (userId: string): Uint8Array => enc.encode(`arthashastra:snapshot:v1:${userId}`);

export interface EngineOptions {
  db: SqlDb;
  dk: Uint8Array;
  userId: string;
  deviceId: string;
  api: SyncApi;
  /** Ids this device had before it was removed and signed in again. What waited under them is sealed again. */
  former?: readonly string[];
  now?: () => number;
  batchSize?: number;
  snapshotEvery?: number;
  snapshotMaxAgeDays?: number;
}

interface StateRow extends Row {
  last_pulled_seq: number;
  last_snapshot_seq: number;
  records_since_snapshot: number;
  last_snapshot_at: string | null;
  hlc: string | null;
  batch_key: string | null;
  batch_last_outbox: number | null;
}

/**
 * Whether an incoming row replaces the local one. A label the user set beats an automatic one
 * whatever the clocks say (AC-S2); otherwise the later HLC wins and an equal HLC is a no-op. A label you took back is
 * written once as a user label without a category (clearLabel in agents/label-clear.ts), so it can replace your label.
 */
export function shouldApply(table: string, local: Row | undefined, incoming: Row): boolean {
  if (!local) return true;
  if (table === "transactions") {
    const [mine, theirs] = [local, incoming].map((r) => (r["label_source"] !== "user" ? "none" : r["category_id"] === null ? "cleared" : "yours"));
    if (mine === "yours" && theirs === "none") return false;
    if (mine === "none" && theirs === "yours") return true;
  }
  return compareHlc(String(incoming["hlc"]), String(local["hlc"])) > 0;
}

export class SyncEngine {
  readonly clock: HlcClock;
  private readonly o: Required<Omit<EngineOptions, "now">> & { now: () => number };
  private readonly columns = new Map<string, string[]>();
  private chain: Promise<unknown> = Promise.resolve();
  private outboxChecked = false;

  constructor(opts: EngineOptions) {
    this.o = {
      batchSize: 500,
      snapshotEvery: SNAPSHOT_EVERY_RECORDS,
      snapshotMaxAgeDays: SNAPSHOT_MAX_AGE_DAYS,
      now: Date.now,
      former: [],
      ...opts,
    };
    this.clock = new HlcClock(opts.deviceId, this.o.now, this.state().hlc ?? undefined);
  }

  // ------------------------------------------------------------------ local writes

  /** Insert or update a row. Missing columns keep their stored values. Returns the row id. */
  upsert(table: string, patch: Row): Promise<string> {
    return this.exclusive(async () => {
      this.assertTable(table);
      const id = typeof patch["id"] === "string" ? patch["id"] : uuid7(this.o.now());
      const existing = this.get(table, id);
      const row: Row = { ...(existing ?? {}), ...patch, id, hlc: this.clock.tick(), deleted: 0 };
      await this.commitLocal(table, row, "upsert");
      return id;
    });
  }

  /** Mark a row deleted. The tombstone syncs so other devices delete it too (AC-S3). */
  remove(table: string, id: string): Promise<void> {
    return this.exclusive(async () => {
      this.assertTable(table);
      const existing = this.get(table, id);
      if (!existing) return;
      await this.commitLocal(table, { ...existing, hlc: this.clock.tick(), deleted: 1 }, "delete");
    });
  }

  get(table: string, id: string): Row | undefined {
    this.assertTable(table);
    return this.o.db.all(`SELECT * FROM ${table} WHERE id = ?`, [id])[0];
  }

  pendingCount(): number {
    return this.o.db.all<{ n: number }>("SELECT count(*) AS n FROM sync_outbox")[0]?.n ?? 0;
  }

  private async commitLocal(table: string, row: Row, op: "upsert" | "delete"): Promise<void> {
    this.assertColumns(table, row);
    const rec: ChangeRecord = {
      id: uuid7(this.o.now()),
      table,
      row_id: String(row["id"]),
      op,
      row,
      hlc: String(row["hlc"]),
      device_id: this.o.deviceId,
    };
    const ciphertext = await this.seal(rec);
    const { db } = this.o;
    db.transaction(() => {
      this.writeRow(table, row);
      db.run("INSERT INTO sync_outbox (ciphertext, created_at) VALUES (?, ?)", [
        ciphertext,
        new Date(this.o.now()).toISOString(),
      ]);
      db.run("UPDATE sync_state SET hlc = ?", [this.clock.last()]);
    });
  }

  // ------------------------------------------------------------------ sync

  /** The server is reachable at last: use the real ids from now on. What was written before goes with the next push. */
  connect(link: { userId: string; deviceId: string; api: SyncApi; former?: readonly string[] }): Promise<void> {
    return this.exclusive(async () => {
      this.o.userId = link.userId;
      this.o.deviceId = link.deviceId;
      this.o.api = link.api;
      this.o.former = link.former ?? [];
      this.outboxChecked = false;
    });
  }

  /** Changes written under the placeholder ids, or under the id of a device that was removed, are sealed again under the
   * ids of now, once, before the first push. */
  private async resealLocal(): Promise<void> {
    if (this.outboxChecked || this.o.deviceId === LOCAL_ID) return;
    const { db } = this.o;
    const fixed: { seq: number; ciphertext: string }[] = [];
    for (const r of db.all<{ seq: number; ciphertext: string }>("SELECT seq, ciphertext FROM sync_outbox ORDER BY seq")) {
      let rec = await this.openAs(r.ciphertext, LOCAL_ID, LOCAL_ID).catch(() => null);
      for (const id of this.o.former) rec ??= await this.openAs(r.ciphertext, this.o.userId, id).catch(() => null);
      if (rec) fixed.push({ seq: r.seq, ciphertext: await this.seal({ ...rec, device_id: this.o.deviceId }) });
    }
    if (fixed.length > 0) {
      db.transaction(() => {
        for (const f of fixed) db.run("UPDATE sync_outbox SET ciphertext = ? WHERE seq = ?", [f.ciphertext, f.seq]);
        // The batch no longer holds the same bytes, so it needs a new idempotency key. Records are safe to repeat.
        db.run("UPDATE sync_state SET batch_key = NULL, batch_last_outbox = NULL");
      });
    }
    this.outboxChecked = true;
  }

  /** Push, then pull, then upload a snapshot if one is due. Safe to call at any time. */
  sync(): Promise<{ pushed: number; pulled: number; snapshot: boolean }> {
    return this.exclusive(async () => {
      const pushed = await this.push();
      const pulled = await this.pull();
      const snapshot = await this.snapshotIfDue();
      return { pushed, pulled, snapshot };
    });
  }

  private async push(): Promise<number> {
    if (this.o.deviceId === LOCAL_ID) throw new Error("Sync is not connected");
    await this.resealLocal();
    const { db, api } = this.o;
    let total = 0;
    for (;;) {
      const st = this.state();
      let key = st.batch_key;
      let lastOutbox = st.batch_last_outbox;
      let rows: { seq: number; ciphertext: string }[];
      if (key && lastOutbox !== null) {
        // A batch was sent but not confirmed: send exactly the same one with the same key.
        rows = db.all("SELECT seq, ciphertext FROM sync_outbox WHERE seq <= ? ORDER BY seq", [lastOutbox]);
        if (rows.length === 0) {
          db.run("UPDATE sync_state SET batch_key = NULL, batch_last_outbox = NULL");
          continue;
        }
      } else {
        rows = db.all("SELECT seq, ciphertext FROM sync_outbox ORDER BY seq LIMIT ?", [this.o.batchSize]);
        if (rows.length === 0) break;
        key = `b-${uuid7(this.o.now())}`;
        lastOutbox = rows[rows.length - 1]!.seq;
        db.run("UPDATE sync_state SET batch_key = ?, batch_last_outbox = ?", [key, lastOutbox]);
      }
      await api.push({ deviceId: this.o.deviceId, idempotencyKey: key!, records: rows.map((r) => r.ciphertext) });
      db.transaction(() => {
        db.run("DELETE FROM sync_outbox WHERE seq <= ?", [lastOutbox!]);
        db.run("UPDATE sync_state SET batch_key = NULL, batch_last_outbox = NULL");
      });
      total += rows.length;
    }
    return total;
  }

  private async pull(): Promise<number> {
    const { db, api } = this.o;
    let applied = 0;
    for (;;) {
      const st = this.state();
      const res = await api.pull(st.last_pulled_seq, 500);
      if (res.snapshotUpto !== null && st.last_pulled_seq < res.snapshotUpto) {
        await this.restoreSnapshot();
        continue;
      }
      const opened: ChangeRecord[] = [];
      for (const r of res.records) {
        if (r.deviceId === null) throw new Error("record without a device id");
        opened.push(await this.open(r.ciphertext, r.deviceId));
      }
      db.transaction(() => {
        for (const rec of opened) applied += this.applyRemote(rec) ? 1 : 0;
        db.run(
          "UPDATE sync_state SET last_pulled_seq = ?, records_since_snapshot = records_since_snapshot + ?, hlc = ?",
          [Math.max(res.nextSeq, st.last_pulled_seq), opened.length, this.clock.last()],
        );
      });
      if (!res.hasMore) break;
    }
    return applied;
  }

  /** New device, or a device that fell behind a snapshot: load it, then the later records. */
  async restoreSnapshot(): Promise<void> {
    const snap = await this.o.api.getSnapshot();
    if (!snap) throw new Error("server announced a snapshot but has none");
    const plain = await unlock(this.o.dk, await fromBase64(snap.ciphertext), snapshotAd(this.o.userId));
    const body = JSON.parse(dec.decode(plain)) as { version: number; rows: { table: string; row: Row }[] };
    if (body.version !== 1) throw new Error("unknown snapshot version");
    const { db } = this.o;
    db.transaction(() => {
      for (const { table, row } of body.rows) this.applyRow(table, row);
      db.run(
        "UPDATE sync_state SET last_pulled_seq = max(last_pulled_seq, ?), last_snapshot_seq = ?, records_since_snapshot = 0, hlc = ?",
        [snap.uptoSeq, snap.uptoSeq, this.clock.last()],
      );
    });
  }

  /** Upload a full snapshot every 5000 records or 30 days, so new devices start fast. */
  async snapshotIfDue(force = false): Promise<boolean> {
    const st = this.state();
    if (st.last_pulled_seq <= st.last_snapshot_seq) return false;
    if (st.last_snapshot_at === null) {
      // The month starts at the first check, so a young account does not snapshot at once.
      this.o.db.run("UPDATE sync_state SET last_snapshot_at = ?", [new Date(this.o.now()).toISOString()]);
      st.last_snapshot_at = new Date(this.o.now()).toISOString();
    }
    const ageMs = this.o.now() - Date.parse(st.last_snapshot_at);
    const aged = st.records_since_snapshot > 0 && ageMs > this.o.snapshotMaxAgeDays * 86_400_000;
    if (!force && st.records_since_snapshot < this.o.snapshotEvery && !aged) return false;
    const rows: { table: string; row: Row }[] = [];
    for (const table of SYNCED_TABLES) {
      for (const row of this.o.db.all(`SELECT * FROM ${table} ORDER BY id`)) rows.push({ table, row });
    }
    const sealed = await lock(this.o.dk, enc.encode(JSON.stringify({ version: 1, rows })), snapshotAd(this.o.userId));
    try {
      await this.o.api.putSnapshot(st.last_pulled_seq, await toBase64(sealed));
    } catch (e) {
      if (e instanceof SyncHttpError && e.status === 409) return false; // another device was first
      throw e;
    }
    this.o.db.run(
      "UPDATE sync_state SET last_snapshot_seq = ?, records_since_snapshot = 0, last_snapshot_at = ?",
      [st.last_pulled_seq, new Date(this.o.now()).toISOString()],
    );
    return true;
  }

  // ------------------------------------------------------------------ internals

  private state(): StateRow {
    return this.o.db.all<StateRow>("SELECT * FROM sync_state WHERE id = 1")[0]!;
  }

  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async seal(rec: ChangeRecord): Promise<string> {
    const bytes = await lock(this.o.dk, enc.encode(JSON.stringify(rec)), recordAd(this.o.userId, rec.device_id));
    return toBase64(bytes);
  }

  private async open(ciphertext: string, deviceId: string): Promise<ChangeRecord> {
    try {
      return await this.openAs(ciphertext, this.o.userId, deviceId);
    } catch (e) {
      // Older apps could send a change still sealed under the placeholder ids. One such record must not stop sync for good.
      const old = await this.openAs(ciphertext, LOCAL_ID, LOCAL_ID).catch(() => null);
      if (old) return old;
      throw e;
    }
  }

  private async openAs(ciphertext: string, userId: string, deviceId: string): Promise<ChangeRecord> {
    const plain = await unlock(this.o.dk, await fromBase64(ciphertext), recordAd(userId, deviceId));
    const rec = JSON.parse(dec.decode(plain)) as ChangeRecord;
    if (rec.device_id !== deviceId) throw new Error("record device mismatch");
    return rec;
  }

  private applyRemote(rec: ChangeRecord): boolean {
    this.clock.receive(rec.hlc);
    if (rec.row["id"] !== rec.row_id) throw new Error("record row id mismatch");
    return this.applyRow(rec.table, { ...rec.row, hlc: rec.hlc });
  }

  private applyRow(table: string, row: Row): boolean {
    this.assertTable(table);
    this.assertColumns(table, row);
    if (typeof row["hlc"] === "string") this.clock.receive(row["hlc"]);
    const local = this.get(table, String(row["id"]));
    if (!shouldApply(table, local, row)) return false;
    this.writeRow(table, row);
    return true;
  }

  private writeRow(table: string, row: Row): void {
    const cols = Object.keys(row);
    const sets = cols.filter((c) => c !== "id").map((c) => `${c} = excluded.${c}`);
    this.o.db.run(
      `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")}) ` +
        `ON CONFLICT(id) DO UPDATE SET ${sets.join(", ")}`,
      cols.map((c) => row[c] as SqlValue),
    );
  }

  private assertTable(table: string): void {
    if (!isSyncedTable(table)) throw new Error(`not a synced table: ${table}`);
  }

  private assertColumns(table: string, row: Row): void {
    let known = this.columns.get(table);
    if (!known) {
      known = this.o.db.all<{ name: string }>(`PRAGMA table_info(${table})`).map((c) => c.name);
      this.columns.set(table, known);
    }
    for (const c of Object.keys(row)) {
      if (!ID_RE.test(c) || !known.includes(c)) throw new Error(`unknown column ${table}.${c}`);
    }
  }
}
