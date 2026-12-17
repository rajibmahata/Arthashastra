import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";

/** Small device-local settings (not synced). Web: localStorage. Android: the Keystore backed secure store. */
const safe = (key: string): string => key.replace(/[^A-Za-z0-9._-]/g, "_"); // SecureStore keys allow only these characters

export const kv = {
  async get(key: string): Promise<string | null> {
    if (Platform.OS === "web") return globalThis.localStorage?.getItem(key) ?? null;
    return SecureStore.getItemAsync(safe(key));
  },
  async set(key: string, value: string): Promise<void> {
    if (Platform.OS === "web") globalThis.localStorage?.setItem(key, value);
    else await SecureStore.setItemAsync(safe(key), value);
  },
  async remove(key: string): Promise<void> {
    if (Platform.OS === "web") globalThis.localStorage?.removeItem(key);
    else await SecureStore.deleteItemAsync(safe(key));
  },
};
