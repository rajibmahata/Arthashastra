/** Android: how long the app may stay in the background before it asks to be unlocked. */
export const AWAY_LIMIT_MS = 5 * 60_000;
/** Web: how long without a touch or a key. */
export const IDLE_LIMIT_MS = 15 * 60_000;
/** How long locking waits for the last sync. */
export const SAVE_LIMIT_MS = 5_000;

/** A clock that was set back counts as due: it must not keep the app open. */
export const isDue = (since: number, now: number, limit: number): boolean => now - since >= limit || now < since;
