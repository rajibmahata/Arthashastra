import * as LocalAuthentication from "expo-local-authentication";
import * as SecureStore from "expo-secure-store";
import { fromBase64, toBase64 } from "@arthashastra/core/src/crypto/index";
import type { Biometrics } from "./biometrics-types";

const key = (email: string): string => `arthashastra.bio.${email.replace(/[^A-Za-z0-9._-]/g, "_")}`;
const OPTIONS = { requireAuthentication: true, authenticationPrompt: "Unlock Arthashastra" } as const;

/**
 * AC-K7. The Data Key is kept in the Android Keystore behind the fingerprint (the key is invalidated when the
 * enrolled fingerprints change, so a new fingerprint cannot open it). The password always still works.
 * The fingerprint never leaves the phone; only this device holds the stored key.
 */
export const biometrics: Biometrics = {
  async supported() {
    return (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync());
  },
  async enabled(email) {
    return (await SecureStore.getItemAsync(`${key(email)}.on`)) === "1";
  },
  async enable(email, dk) {
    try {
      await SecureStore.setItemAsync(key(email), await toBase64(dk), OPTIONS);
      await SecureStore.setItemAsync(`${key(email)}.on`, "1");
      return true;
    } catch {
      await SecureStore.deleteItemAsync(key(email)).catch(() => undefined);
      return false;
    }
  },
  async unlock(email) {
    try {
      const stored = await SecureStore.getItemAsync(key(email), OPTIONS);
      if (!stored) return null;
      return await fromBase64(stored);
    } catch {
      return null;
    }
  },
  async disable(email) {
    await SecureStore.deleteItemAsync(key(email)).catch(() => undefined);
    await SecureStore.deleteItemAsync(`${key(email)}.on`).catch(() => undefined);
  },
};
