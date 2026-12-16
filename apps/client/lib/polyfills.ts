import * as ExpoCrypto from "expo-crypto";

// Hermes has no globalThis.crypto. Ids need a synchronous secure random source.
const g = globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } };
if (!g.crypto?.getRandomValues) {
  g.crypto = { ...(g.crypto ?? {}), getRandomValues: ExpoCrypto.getRandomValues as never };
}
