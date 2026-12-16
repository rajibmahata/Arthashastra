import { httpSyncApi } from "@arthashastra/core/src/sync/http";
import type { SyncApi } from "@arthashastra/core/src/sync/types";
import { API_URL } from "./config";

export interface SyncLink {
  userId: string;
  deviceId: string;
  api: SyncApi;
}

/** The user id is the `sub` claim of the access token. It is not secret and not verified here: the server checks every call. */
export function userIdOf(accessToken: string): string {
  const payload = accessToken.split(".")[1] ?? "";
  const json = atob(payload.replace(/-/g, "+").replace(/_/g, "/"));
  const sub = (JSON.parse(json) as { sub?: string }).sub;
  if (!sub) throw new Error("No user in token");
  return sub;
}

const keyFor = (email: string): string => `arthashastra.device.${email}`;

/** Forgets the device id, after the account is deleted. */
export const forgetDeviceId = (email: string): void => localStorage.removeItem(keyFor(email));

/** The id this browser registered with, if it has registered. */
export const getDeviceId = (email: string): string | null => localStorage.getItem(keyFor(email));

/** This browser registers once as a device; the server only accepts pushes from registered devices. */
export async function connectSync(email: string, getToken: () => string): Promise<SyncLink> {
  const token = getToken();
  let deviceId = localStorage.getItem(keyFor(email));
  if (!deviceId) {
    const res = await fetch(`${API_URL}/api/v1/devices`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Web browser", platform: "web" }),
    });
    if (!res.ok) throw new Error(`Device registration failed with ${res.status}`);
    deviceId = ((await res.json()) as { id: string }).id;
    localStorage.setItem(keyFor(email), deviceId);
  }
  return { userId: userIdOf(token), deviceId, api: httpSyncApi(fetch as never, API_URL, async () => getToken()) };
}
