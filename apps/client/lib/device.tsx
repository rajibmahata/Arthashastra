import { AppState, Platform } from "react-native";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ensureCategories, type LabelEnv } from "@arthashastra/core/src/agents/label";
import { httpProcessApi } from "@arthashastra/core/src/agents/process-api";
import { phoneReadsSms } from "@arthashastra/core/src/sms/index";
import { searchHasher } from "@arthashastra/core/src/crypto/index";
import { migrate } from "@arthashastra/core/src/db/migrate";
import type { SqlDb } from "@arthashastra/core/src/db/types";
import { SyncEngine } from "@arthashastra/core/src/sync/engine";
import { seedDemo } from "@arthashastra/core/src/views/demo";
import { useAuth } from "./auth-context";
import { API_URL, DEMO, DEMO_NOW } from "./config";
import { connectSync, type SyncLink } from "./sync-link";
import { foreground } from "./background";
import { openDeviceDb } from "./open-db";
import { httpInboxApi } from "@arthashastra/core/src/inbox/index";
import { openingTick } from "./tick";

type Phase = "opening" | "ready" | "error";

interface Device {
  phase: Phase;
  db: SqlDb | null;
  engine: SyncEngine | null;
  /** What the device agents need: the database, the engine, the stateless server API and the payee hasher. */
  env: LabelEnv | null;
  /** Bumps after every local write or sync, so screens read again. */
  version: number;
  /** "synced", "offline" (the server could not be reached), "local" (demo, nothing to sync with). */
  sync: "syncing" | "synced" | "offline" | "local";
  now(): number;
  refresh(): void;
  syncNow(): Promise<void>;
}

const Ctx = createContext<Device | null>(null);

/**
 * The device database of the signed-in person. It lives in memory while the app is unlocked and
 * is rebuilt from the encrypted sync records on the next unlock, so locking leaves no readable
 * data behind. The provider itself is always mounted; it holds a database only while a session exists.
 */
export function DeviceProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const [phase, setPhase] = useState<Phase>("opening");
  const [version, setVersion] = useState(0);
  const [syncState, setSync] = useState<Device["sync"]>(DEMO ? "local" : "syncing");
  const parts = useRef<{ db: SqlDb; engine: SyncEngine; env: LabelEnv; link: SyncLink | null } | null>(null);
  const token = useRef(session?.accessToken ?? "");
  token.current = session?.accessToken ?? "";
  const now = useCallback(() => (DEMO ? DEMO_NOW : Date.now()), []);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    if (!session) {
      // Locked or signed out: nothing readable stays in memory.
      parts.current = null;
      setPhase("opening");
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const db = await openDeviceDb(session.dk, session.vault.email);
        migrate(db);
        const link = DEMO ? null : await connectSync(session.vault.email, () => token.current).catch(() => null);
        const engine = new SyncEngine({
          db,
          dk: session.dk,
          userId: link?.userId ?? "local",
          deviceId: link?.deviceId ?? "local",
          api: link?.api ?? { push: reject, pull: reject, putSnapshot: reject, getSnapshot: reject },
          now,
        });
        await ensureCategories({ db, engine });
        if (DEMO) await seedDemo({ db, engine }, { now: DEMO_NOW });
        if (cancelled) return;
        const env: LabelEnv = { db, engine, api: phoneReadsSms(httpProcessApi(fetch as never, API_URL, async () => token.current)), hash: await searchHasher(session.dk), now };
        if (cancelled) return;
        parts.current = { db, engine, env, link };
        foreground.active = true;
        setPhase("ready");
        setVersion((v) => v + 1);
        if (!DEMO)
          void openingTick(env, session.vault.email, now, link ? { db, engine, dk: session.dk, api: httpInboxApi(fetch as never, API_URL, async () => token.current) } : undefined)
            .catch(() => undefined)
            .then(() => !cancelled && setVersion((v) => v + 1));
        if (!link) setSync(DEMO ? "local" : "offline");
        else
          engine
            .sync()
            .then(() => !cancelled && setSync("synced"))
            .catch(() => !cancelled && setSync("offline"))
            .finally(() => !cancelled && setVersion((v) => v + 1));
      } catch {
        if (!cancelled) setPhase("error");
      }
    })();
    return () => {
      cancelled = true;
      foreground.active = false;
      parts.current = null;
    };
  }, [session, now]);

  // Coming back to the app (not only opening it fresh): read texts that arrived meanwhile, then sync. Throttled to
  // once a minute so flipping between apps costs nothing. Android only; the web has no texts.
  const lastResume = useRef(Date.now());
  useEffect(() => {
    if (DEMO || Platform.OS !== "android" || !session) return;
    const email = session.vault.email;
    const sub = AppState.addEventListener("change", (state) => {
      const p = parts.current;
      if (state !== "active" || !p || Date.now() - lastResume.current < 60_000) return;
      lastResume.current = Date.now();
      void openingTick(p.env, email, now)
        .then(() => (p.link ? p.engine.sync() : undefined))
        .catch(() => undefined)
        .then(() => setVersion((v) => v + 1));
    });
    return () => sub.remove();
  }, [session, now]);

  const syncNow = useCallback(async () => {
    const p = parts.current;
    if (!p) return;
    setSync("syncing");
    try {
      await p.engine.sync();
      setSync(p.link ? "synced" : "offline");
    } catch {
      setSync("offline");
    }
    setVersion((v) => v + 1);
  }, []);

  const value = useMemo<Device>(
    () => ({ phase, db: parts.current?.db ?? null, engine: parts.current?.engine ?? null, env: parts.current?.env ?? null, version, sync: syncState, now, refresh, syncNow }),
    [phase, version, syncState, now, refresh, syncNow],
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
