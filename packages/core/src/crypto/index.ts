// Key handling (docs/12 section 3). Same bytes as tools/recover/arthashastra_recover/crypto.py.
// Blob: 0x01 || nonce (24) || XChaCha20-Poly1305 ciphertext. Associated data names the purpose.
import { sha256 } from "@noble/hashes/sha2.js";
import _sodium from "libsodium-wrappers-sumo";

export const MODULE = "crypto" as const;
export const VERSION = 1;
export const KEY_BYTES = 32;
export const NONCE_BYTES = 24;
export const SALT_BYTES = 16;
// libsodium MODERATE is 256 MB; the owner default is 64 MB with 3 passes (docs/12).
export const DEFAULT_KDF: KdfParams = { opslimit: 3, memlimit: 64 * 1024 * 1024 };
const enc = new TextEncoder();
export const AD = {
  dkPassword: enc.encode("arthashastra:dk:password"),
  dkAdmin: enc.encode("arthashastra:dk:admin"),
  dkCode: enc.encode("arthashastra:dk:code"),
} as const;

export interface KdfParams {
  opslimit: number;
  memlimit: number;
}
export interface PasswordKeys {
  authKey: Uint8Array;
  wrapKey: Uint8Array;
}

/** Wrong key, damaged data or an unknown format. Never names the data. */
export class CryptoError extends Error {}

export async function ready(): Promise<typeof _sodium> {
  await _sodium.ready;
  return _sodium;
}

export async function randomBytes(n: number): Promise<Uint8Array> {
  return (await ready()).randombytes_buf(n);
}

export async function derivePasswordKeys(
  password: string,
  salt: Uint8Array,
  params: KdfParams = DEFAULT_KDF,
): Promise<PasswordKeys> {
  const s = await ready();
  if (salt.length !== SALT_BYTES) throw new CryptoError("salt must be 16 bytes");
  const secret = enc.encode(password.normalize("NFKC"));
  const out = s.crypto_pwhash(64, secret, salt, params.opslimit, params.memlimit, s.crypto_pwhash_ALG_ARGON2ID13);
  return { authKey: out.slice(0, 32), wrapKey: out.slice(32) };
}

const strict = new TextDecoder("utf-8", { fatal: true });
/** Associated data is always a short text naming the purpose. The React Native libsodium build takes it as a string only,
 * so it is passed as text; the bytes are the same UTF-8. */
function adText(ad: Uint8Array): string {
  try {
    return strict.decode(ad);
  } catch {
    throw new CryptoError("associated data must be text");
  }
}

/** `nonce` is for test vectors only; leave it out everywhere else. */
export async function lock(key: Uint8Array, plaintext: Uint8Array, ad: Uint8Array, nonce?: Uint8Array): Promise<Uint8Array> {
  const s = await ready();
  if (key.length !== KEY_BYTES) throw new CryptoError("key must be 32 bytes");
  const n = nonce ?? s.randombytes_buf(NONCE_BYTES);
  const body = s.crypto_aead_xchacha20poly1305_ietf_encrypt(plaintext, adText(ad), null, n, key);
  const out = new Uint8Array(1 + n.length + body.length);
  out[0] = VERSION;
  out.set(n, 1);
  out.set(body, 1 + n.length);
  return out;
}

export async function unlock(key: Uint8Array, blob: Uint8Array, ad: Uint8Array): Promise<Uint8Array> {
  const s = await ready();
  if (blob.length < 1 + NONCE_BYTES + 16 || blob[0] !== VERSION || key.length !== KEY_BYTES) {
    throw new CryptoError("cannot open");
  }
  try {
    return s.crypto_aead_xchacha20poly1305_ietf_decrypt(
      null,
      blob.slice(1 + NONCE_BYTES),
      adText(ad),
      blob.slice(1, 1 + NONCE_BYTES),
      key,
    );
  } catch {
    throw new CryptoError("cannot open");
  }
}

/** A 32 byte key for one purpose (search hashes, database key), derived from the DK. */
export async function subKey(dk: Uint8Array, label: string): Promise<Uint8Array> {
  return (await ready()).crypto_generichash(32, enc.encode(label), dk);
}

/** A keyed hash for matching without showing the text (names in rules). Same text, same hash,
 * on every device that has the DK. */
export async function searchHasher(dk: Uint8Array): Promise<(text: string) => string> {
  const sodium = await ready();
  const key = await subKey(dk, "search");
  return (text) => sodium.to_hex(sodium.crypto_generichash(32, enc.encode(text), key));
}

export async function generateDataKey(): Promise<Uint8Array> {
  return randomBytes(KEY_BYTES);
}

export async function sealToAdmin(dk: Uint8Array, adminPublic: Uint8Array): Promise<Uint8Array> {
  const sealed = (await ready()).crypto_box_seal(dk, adminPublic);
  return Uint8Array.from([VERSION, ...sealed]);
}

export async function unsealFromAdmin(blob: Uint8Array, adminPublic: Uint8Array, adminSecret: Uint8Array): Promise<Uint8Array> {
  const s = await ready();
  if (blob.length === 0 || blob[0] !== VERSION) throw new CryptoError("cannot open");
  try {
    return s.crypto_box_seal_open(blob.slice(1), adminPublic, adminSecret);
  } catch {
    throw new CryptoError("cannot open");
  }
}

export async function hex(bytes: Uint8Array): Promise<string> {
  return (await ready()).to_hex(bytes);
}
export async function fromHex(text: string): Promise<Uint8Array> {
  // Written out because the React Native libsodium build has no from_hex.
  if (text.length % 2 !== 0 || /[^0-9a-fA-F]/.test(text)) throw new CryptoError("not hex");
  const out = new Uint8Array(text.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(text.slice(2 * i, 2 * i + 2), 16);
  return out;
}

/** SHA-256 of a UTF-8 text as lower case hex. Used for source_hash of inputs. */
export async function sha256Hex(text: string): Promise<string> {
  const s = await ready();
  return s.to_hex(sha256(enc.encode(text))); // pure JS: the React Native libsodium build has no SHA-256 binding
}

export async function toBase64(bytes: Uint8Array): Promise<string> {
  const s = await ready();
  return s.to_base64(bytes, s.base64_variants.ORIGINAL);
}

export async function fromBase64(text: string): Promise<Uint8Array> {
  const s = await ready();
  return s.from_base64(text, s.base64_variants.ORIGINAL);
}

// ---- inbox (M13): results the server sealed for this user while no device was open

export interface InboxKeyPair {
  publicKey: Uint8Array;
  privateKey: Uint8Array;
}

/** The inbox key pair is derived from the Data Key, so every device of the user has the same one and the server never has the private half. */
export async function inboxKeyPair(dk: Uint8Array): Promise<InboxKeyPair> {
  const s = await ready();
  const k = s.crypto_box_seed_keypair(await subKey(dk, "inbox"));
  return { publicKey: k.publicKey, privateKey: k.privateKey };
}

/** Opens what the server sealed with `crypto_box_seal`: version byte, then the sealed box. */
export async function openInbox(blob: Uint8Array, keys: InboxKeyPair): Promise<Uint8Array> {
  const s = await ready();
  if (blob.length < 2 || blob[0] !== VERSION) throw new CryptoError("cannot open");
  try {
    return s.crypto_box_seal_open(blob.slice(1), keys.publicKey, keys.privateKey);
  } catch {
    throw new CryptoError("cannot open");
  }
}
