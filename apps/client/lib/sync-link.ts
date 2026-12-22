import { httpSyncApi } from "@arthashastra/core/src/sync/http";
import type { SyncApi } from "@arthashastra/core/src/sync/types";
import { Platform } from "react-native";
import { kv } from "./kv";
import { API_URL } from "./config";

export interface SyncLink {
  userId: string;
  deviceId: string;
  api: SyncApi;
}

/** Like userIdOf, for a token that may be empty (an offline unlock). */
export function userIdIn(accessToken: string): string | undefined {
  try {
    return userIdOf(accessToken);
  } catch {
    return undefined;
  }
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
export const forgetDeviceId = (email: string): void => {
  known.delete(keyFor(email));
  void kv.remove(keyFor(email));
  void kv.remove(`arthashastra.sync.ids.${email}`);
};

/** The id this browser registered with, if it has registered. */
export const getDeviceId = (email: string): string | null => known.get(keyFor(email)) ?? null;
const known = new Map<string, string>(); // filled when sync connects, so screens can read it without waiting

/** This browser registers once as a device; the server only accepts pushes from registered devices. A device that has
 * registered before needs no network here: what changes offline is then already sealed for the right device. */
export async function connectSync(email: string, getToken: () => Promise<string>, signedInAs?: string): Promise<SyncLink> {
  const api = httpSyncApi(fetch as never, API_URL, getToken);
  const idsKey = `arthashastra.sync.ids.${email}`;
  let deviceId = await kv.get(keyFor(email));
  const ids = readIds(await kv.get(idsKey));
  // The account was deleted elsewhere and made again with this email: the old device is not one of the new account.
  if (ids && signedInAs && ids.userId !== signedInAs) deviceId = null;
  if (deviceId && ids?.deviceId === deviceId) {
    known.set(keyFor(email), deviceId);
    return { ...ids, api };
  }
  const token = await getToken();
  const userId = userIdOf(token);
  if (!deviceId) {
    const res = await fetch(`${API_URL}/api/v1/devices`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(Platform.OS === "web" ? { name: "Web browser", platform: "web" } : { name: "Android phone", platform: "android" }),
    });
    if (!res.ok) throw new Error(`Device registration failed with ${res.status}`);
    deviceId = ((await res.json()) as { id: string }).id;
    await kv.set(keyFor(email), deviceId);
  }
  known.set(keyFor(email), deviceId);
  await kv.set(idsKey, JSON.stringify({ userId, deviceId })); // read by the background task and the next offline unlock
  return { userId, deviceId, api };
}

function readIds(text: string | null): { userId: string; deviceId: string } | null {
  try {
    const v = JSON.parse(text ?? "null") as { userId?: unknown; deviceId?: unknown } | null;
    return typeof v?.userId === "string" && typeof v.deviceId === "string" ? { userId: v.userId, deviceId: v.deviceId } : null;
  } catch {
    return null;
  }
}
