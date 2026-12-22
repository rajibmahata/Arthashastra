/**
 * The access token of an open session. It lives 15 minutes; an app that stays open needs a new one, or sync, uploads and
 * the account pages all fail. A token close to its end is swapped with the refresh cookie before it is used.
 *
 * The server gives a new refresh cookie each time and ends the session when an old one comes back, so only one refresh
 * runs at a time: calls that arrive meanwhile wait for the same answer.
 */
const EARLY_MS = 60_000;

/** When an access token ends, in epoch ms. 0 when it cannot be read, so an empty token is refreshed. */
export function tokenEnds(token: string): number {
  try {
    const json = atob((token.split(".")[1] ?? "").replace(/-/g, "+").replace(/_/g, "/"));
    const exp = (JSON.parse(json) as { exp?: unknown }).exp;
    return typeof exp === "number" ? exp * 1000 : 0;
  } catch {
    return 0;
  }
}

/** `refresh` gives a new token, or null when it could not. */
export function tokenKeeper(refresh: () => Promise<string | null>, now: () => number = Date.now) {
  const latest = new WeakMap<object, string>();
  let running: Promise<string | null> | null = null;
  return async (session: { accessToken: string } | null): Promise<string> => {
    if (!session) return "";
    const have = latest.get(session) ?? session.accessToken;
    if (tokenEnds(have) - now() > EARLY_MS) return have;
    running ??= refresh()
      .catch(() => null)
      .finally(() => {
        running = null;
      });
    const next = await running;
    if (next) latest.set(session, next);
    return next ?? have; // still good for a moment, or the server says no and the screen explains it
  };
}
