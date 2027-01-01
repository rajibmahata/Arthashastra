import { AppState, Platform } from "react-native";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ensureCategories, type LabelEnv } from "@arthashastra/core/src/agents/label";
import { httpProcessApi } from "@arthashastra/core/src/agents/process-api";
import { phoneReadsSms } from "@arthashastra/core/src/sms/index";
import { searchHasher } from "@arthashastra/core/src/crypto/index";
import { migrate } from "@arthashastra/core/src/db/migrate";
import type { SqlDb } from "@arthashastra/core/src/db/types";
import { LOCAL_ID, SyncEngine } from "@arthashastra/core/src/sync/engine";
import type { Session } from "@arthashastra/core/src/auth/index";
import { seedDemo } from "@arthashastra/core/src/views/demo";
import { useAuth } from "./auth-context";
import { API_URL, DEMO, DEMO_NOW } from "./config";
import { connectSync, userIdIn, type SyncLink } from "./sync-link";
import { SyncHttpError } from "@arthashastra/core/src/sync/http";
import { foreground } from "./background";
import { openDeviceDb } from "./open-db";
import { httpInboxApi } from "@arthashastra/core/src/inbox/index";
import { freshToken } from "./fresh-token";
import { newMessages, openingTick } from "./tick";
import { warmScreens } from "./warm";

type Phase = "opening" | "ready" | "error";

/** Several writes close together go in one push. */
const SEND_AFTER_MS = 800;
/** How long a browser waits for the first sync before it opens with what it has. */
const FIRST_SYNC_MS = 15_000;

interface Parts {
  db: SqlDb;
  engine: SyncEngine;
  env: LabelEnv;
  link: SyncLink | null;
  session: Session;
}

export interface Device {
  phase: Phase;
  db: SqlDb | null;
  engine: SyncEngine | null;
  /** What the device agents need: the database, the engine, the stateless server API and the payee hasher. */
  env: LabelEnv | null;
  /** Bumps after every local write or sync, so screens read again. */
  version: number;
  /** "synced", "offline" (the server could not be reached), "removed" (this device was taken off the account), "local" (demo). */
  sync: "syncing" | "synced" | "offline" | "removed" | "local";
  now(): number;
  /** Call after every local write: screens read again and the change is sent to your other devices. */
  refresh(): void;
  syncNow(): Promise<void>;
  /** Android: read the bank messages that just arrived. Does nothing while a read is running. */
  readMessages(): Promise<void>;
  /** Try again after the database could not be opened. */
  reopen(): void;
}

const Ctx = createContext<Device | null>(null);

/**
 * The device database of the signed-in person. It lives in memory while the app is unlocked and
 * is rebuilt from the encrypted sync records on the next unlock (web), so locking leaves no readable
 * data behind. The provider itself is always mounted; it holds a database only while a session exists.
 */
export function DeviceProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const [phase, setPhase] = useState<Phase>("opening");
  const [version, setVersion] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [syncState, setSync] = useState<Device["sync"]>(DEMO ? "local" : "syncing");
  const parts = useRef<Parts | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const now = useCallback(() => (DEMO ? DEMO_NOW : Date.now()), []);

  /** One sync, connecting first when the server could not be reached at the start. Says whether it worked. */
  const syncParts = useCallback(async (p: Parts): Promise<boolean> => {
    if (DEMO) return true;
    const mine = (): boolean => parts.current === p;
    try {
      if (!p.link) {
        p.link = await connectSync(p.session.vault.email, () => freshToken(p.session), userIdIn(p.session.accessToken));
        await p.engine.connect(p.link);
      }
      const { pulled } = await p.engine.sync();
      if (mine()) {
        setSync("synced");
        if (pulled > 0) setVersion((v) => v + 1);
      }
      return true;
    } catch (e) {
      // Changes are taken only from a device on the account: "not found" means this one was removed.
      if (mine()) setSync(e instanceof SyncHttpError && e.status === 404 ? "removed" : "offline");
      return false;
    }
  }, []);

  /** Send what was just written. In a browser the data is only in memory, so a change that is not sent is lost on reload. */
  const syncSoon = useCallback(() => {
    if (DEMO) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      if (!parts.current) return;
      setSync((s) => (s === "synced" ? "syncing" : s)); // Home says that a locked copy is being sent
      void syncParts(parts.current);
    }, SEND_AFTER_MS);
  }, [syncParts]);

  const refresh = useCallback(() => {
    setVersion((v) => v + 1);
    syncSoon();
  }, [syncSoon]);

  useEffect(() => {
    setPhase("opening");
    if (!session) {
      // Locked or signed out: nothing readable stays in memory.
      parts.current = null;
      return;
    }
    let cancelled = false;
    if (!DEMO) setSync("syncing");
    (async () => {
      try {
        const token = () => freshToken(session);
        const db = await openDeviceDb(session.dk, session.vault.email);
        migrate(db);
        const link = DEMO ? null : await connectSync(session.vault.email, token, userIdIn(session.accessToken)).catch(() => null);
        const engine = new SyncEngine({
          db,
          dk: session.dk,
          userId: link?.userId ?? LOCAL_ID,
          deviceId: link?.deviceId ?? LOCAL_ID,
          api: link?.api ?? { push: reject, pull: reject, putSnapshot: reject, getSnapshot: reject },
          ...(link ? { former: link.former } : {}),
          now,
        });
        const env: LabelEnv = { db, engine, api: phoneReadsSms(httpProcessApi(fetch as never, API_URL, token)), hash: await searchHasher(session.dk), now };
        if (cancelled) return;
        const p: Parts = { db, engine, env, link, session };
        parts.current = p;
        foreground.active = true;
        // A browser starts with an empty database: fetch the data first, or Home says there is none and the alerts are
        // worked out from nothing. The phone has its data already and opens at once.
        const first = DEMO ? null : syncParts(p);
        if (Platform.OS === "web" && first) await Promise.race([first, new Promise((done) => setTimeout(done, FIRST_SYNC_MS))]);
        if (cancelled) return;
        await ensureCategories({ db, engine });
        if (DEMO) await seedDemo({ db, engine }, { now: DEMO_NOW, twice: true, monthEnd: true, autopay: true, upcoming: true, bills: true });
        if (cancelled) return;
        setPhase("ready");
        setVersion((v) => v + 1);
        if (!DEMO)
          void openingTick(env, session.vault.email, now, link ? { db, engine, dk: session.dk, api: httpInboxApi(fetch as never, API_URL, token) } : undefined)
            .catch(() => undefined)
            .then(() => {
              if (!cancelled) refresh();
            });
      } catch {
        if (!cancelled) setPhase("error");
      }
    })();
    return () => {
      cancelled = true;
      foreground.active = false;
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      const p = parts.current;
      parts.current = null;
      if (p && !DEMO && p.engine.pendingCount() > 0) void syncParts(p); // locked right after a change: still send it
    };
  }, [session, now, attempt, refresh, syncParts]);

  // The code of every screen, so all of them open without a connection.
  const open = session !== null;
  useEffect(() => (open ? warmScreens() : undefined), [open]);

  // Coming back to the app (not only opening it fresh): on the phone read texts that arrived meanwhile, then sync.
  // Throttled to once a minute so flipping between apps costs nothing. Leaving it sends what is still waiting.
  const lastResume = useRef(Date.now());
  const reading = useRef<Promise<unknown> | null>(null);
  /** One reading of the inbox at a time: a second one would look at the same messages. */
  const once = useCallback(async (read: () => Promise<unknown>): Promise<void> => {
    if (reading.current) return void (await reading.current);
    reading.current = read().catch(() => undefined);
    await reading.current;
    reading.current = null;
  }, []);
  useEffect(() => {
    if (DEMO || !session) return;
    const email = session.vault.email;
    const sub = AppState.addEventListener("change", (state) => {
      const p = parts.current;
      if (!p) return;
      if (state !== "active") {
        if (timer.current) {
          clearTimeout(timer.current);
          timer.current = null;
          void syncParts(p);
        }
        return;
      }
      if (Date.now() - lastResume.current < 60_000) return;
      lastResume.current = Date.now();
      void (Platform.OS === "android" ? once(() => openingTick(p.env, email, now)) : Promise.resolve())
        .then(() => syncParts(p))
        .then(() => setVersion((v) => v + 1));
    });
    return () => sub.remove();
  }, [session, now, syncParts, once]);

  const readMessages = useCallback(async () => {
    const p = parts.current;
    if (!p || DEMO || Platform.OS !== "android") return;
    await once(async () => {
      if (await newMessages(p.env, p.session.vault.email, now)) refresh();
    });
  }, [now, once, refresh]);

  // Closing the browser tab with changes not yet sent would lose them, so the browser asks first.
  useEffect(() => {
    if (DEMO || Platform.OS !== "web" || !session) return;
    const ask = (e: Event): void => {
      if ((parts.current?.engine.pendingCount() ?? 0) > 0) e.preventDefault();
    };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [session]);

  const syncNow = useCallback(async () => {
    const p = parts.current;
    if (!p || DEMO) return;
    setSync("syncing");
    await syncParts(p);
    setVersion((v) => v + 1);
  }, [syncParts]);
  const reopen = useCallback(() => setAttempt((a) => a + 1), []);

  const ready = phase === "ready" ? parts.current : null;
  const value = useMemo<Device>(
    () => ({ phase, db: ready?.db ?? null, engine: ready?.engine ?? null, env: ready?.env ?? null, version, sync: syncState, now, refresh, syncNow, readMessages, reopen }),
    [phase, ready, version, syncState, now, refresh, syncNow, readMessages, reopen],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

const reject = (): Promise<never> => Promise.reject(new Error("Sync is not connected"));

export function useDevice(): Device {
  const d = useContext(Ctx);
  if (!d) throw new Error("useDevice outside DeviceProvider");
  return d;
}

/** Runs a read model over the device database; reads again after every change. */
export function useView<T>(read: (db: SqlDb, now: number) => T, deps: readonly unknown[] = []): { data: T | null; phase: Phase } {
  const d = useDevice();
  const data = useMemo(() => (d.db ? read(d.db, d.now()) : null), [d.db, d.version, ...deps]);
  return { data, phase: d.phase };
}
