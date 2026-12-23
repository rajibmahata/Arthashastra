import { httpAuthApi, refreshSession } from "@arthashastra/core/src/auth/index";
import { API_URL } from "./config";
import { tokenKeeper } from "./token";

type Locks = { request<T>(name: string, work: () => Promise<T>): Promise<T> };

/** Two tabs of one browser share the refresh cookie, so they take turns. */
const oneTabAtATime = <T>(work: () => Promise<T>): Promise<T> => {
  const locks = (globalThis.navigator as { locks?: Locks } | undefined)?.locks;
  return locks ? locks.request("arthashastra.refresh", work) : work();
};

/** An access token that works now, for the session given. */
export const freshToken = tokenKeeper(() => oneTabAtATime(() => refreshSession(httpAuthApi(fetch as never, API_URL))));
