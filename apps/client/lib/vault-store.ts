import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import type { Vault, VaultStore } from "@arthashastra/core/src/auth/service";

const KEY = "arthashastra.vault";

/** The vault is ciphertext plus salt and parameters. Web: localStorage. Android: Keystore backed store. */
export const vaultStore: VaultStore = {
  async load() {
    const raw = Platform.OS === "web" ? globalThis.localStorage?.getItem(KEY) ?? null : await SecureStore.getItemAsync(KEY);
    return raw ? (JSON.parse(raw) as Vault) : null;
  },
  async save(v) {
    const raw = JSON.stringify(v);
    if (Platform.OS === "web") globalThis.localStorage?.setItem(KEY, raw);
    else await SecureStore.setItemAsync(KEY, raw);
  },
  async clear() {
    if (Platform.OS === "web") globalThis.localStorage?.removeItem(KEY);
    else await SecureStore.deleteItemAsync(KEY);
  },
};
