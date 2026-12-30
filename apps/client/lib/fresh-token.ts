import { httpAuthApi, renewSession, type AuthApi, type Renewal } from "@arthashastra/core/src/auth/index";
import { API_URL } from "./config";
import { tokenKeeper } from "./token";

type Locks = { request<T>(name: string, work: () => Promise<T>): Promise<T> };

/** Two tabs of one browser share the refresh cookie, so they take turns. */
const oneTabAtATime = <T>(work: () => Promise<T>): Promise<T> => {
  const locks = (globalThis.navigator as { locks?: Locks } | undefined)?.locks;
  return locks ? locks.request("arthashastra.refresh", work) : work();
};

let running: Promise<Renewal> | null = null;

/**
 * The only way to use the refresh cookie. The server ends the sign in when an old cookie comes back, so unlocking, an
 * open app and the background check must never refresh side by side: whoever comes second gets the same answer.
 */
export function renewOnce(api: AuthApi = httpAuthApi(fetch as never, API_URL)): Promise<Renewal> {
  running ??= oneTabAtATime(() => renewSession(api)).finally(() => {
    running = null;
  });
  return running;
}

export const renewedToken = async (): Promise<string | null> => {
  const r = await renewOnce();
  return r.state === "open" ? r.token : null;
};

/** An access token that works now, for the session given. */
export const freshToken = tokenKeeper(renewedToken);
