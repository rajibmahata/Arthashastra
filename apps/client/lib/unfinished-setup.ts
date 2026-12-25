import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import type { SignupOut } from "@arthashastra/core/src/auth/api";
import { parseUnfinished, type Unfinished } from "./setup-waiting";

const KEY = "arthashastra.setup.unfinished";

/**
 * An account whose authenticator is not linked yet. Linking means leaving the app, and Android may close it meanwhile;
 * without this the setup key would be gone and the account could never be opened. It holds no password and no Data Key,
 * so the password is asked again. Android: the Keystore backed store. Web: this tab only. Removed when the setup ends.
 */
export const unfinishedSetup = {
  async load(now: number): Promise<Unfinished | null> {
    const raw = Platform.OS === "web" ? (globalThis.sessionStorage?.getItem(KEY) ?? null) : await SecureStore.getItemAsync(KEY);
    const found = parseUnfinished(raw, now);
    if (raw && !found) await this.clear();
    return found;
  },
  async save(email: string, setup: SignupOut, now: number): Promise<void> {
    const raw = JSON.stringify({ email, setup, savedAt: now } satisfies Unfinished);
    if (Platform.OS === "web") globalThis.sessionStorage?.setItem(KEY, raw);
    else await SecureStore.setItemAsync(KEY, raw);
  },
  /** This account is open now. A setup of another account stays. */
  async finished(email: string): Promise<void> {
    if ((await this.load(Date.now()))?.email === email) await this.clear();
  },
  async clear(): Promise<void> {
    if (Platform.OS === "web") globalThis.sessionStorage?.removeItem(KEY);
    else await SecureStore.deleteItemAsync(KEY);
  },
};
