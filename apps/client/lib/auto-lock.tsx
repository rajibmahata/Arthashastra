import { useEffect, useRef } from "react";
import { AppState, Platform } from "react-native";
import { useAuth } from "./auth-context";
import { DEMO } from "./config";
import { useDevice } from "./device";
import { AWAY_LIMIT_MS, IDLE_LIMIT_MS, SAVE_LIMIT_MS, isDue } from "./auto-lock-rule";

/**
 * Locks the app when it was left alone: after 5 minutes in the background on Android, after 15 minutes without a
 * touch or a key on the web. The Data Key leaves memory and the password (or the fingerprint) opens it again.
 * Changes not sent yet are synced first, because the web database lives in memory only.
 */
export function AutoLock() {
  const { status, lock } = useAuth();
  const { syncNow } = useDevice();
  const latest = useRef({ lock, syncNow });
  latest.current = { lock, syncNow };

  useEffect(() => {
    if (DEMO || status !== "signed-in") return;
    let done = false;
    const lockNow = (): void => {
      if (done) return;
      done = true;
      const saved = latest.current.syncNow().catch(() => undefined);
      void Promise.race([saved, new Promise((r) => setTimeout(r, SAVE_LIMIT_MS))]).then(() => latest.current.lock());
    };

    if (Platform.OS !== "web") {
      let leftAt: number | null = null;
      const sub = AppState.addEventListener("change", (state) => {
        if (state === "background") leftAt = Date.now();
        else if (state === "active") {
          // The database is a file here, so nothing is lost by locking before a sync.
          if (leftAt !== null && isDue(leftAt, Date.now(), AWAY_LIMIT_MS)) latest.current.lock();
          leftAt = null;
        }
      });
      return () => sub.remove();
    }

    let lastUsed = Date.now();
    const check = (): void => {
      if (isDue(lastUsed, Date.now(), IDLE_LIMIT_MS)) lockNow();
    };
    const used = (): void => {
      check(); // the first touch after a laptop wakes up must not count as use
      lastUsed = Date.now();
    };
    const events = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    for (const e of events) window.addEventListener(e, used, { passive: true, capture: true });
    document.addEventListener("visibilitychange", check);
    const timer = setInterval(check, 30_000);
    return () => {
      for (const e of events) window.removeEventListener(e, used, { capture: true });
      document.removeEventListener("visibilitychange", check);
      clearInterval(timer);
    };
  }, [status]);

  return null;
}
