// Key handling (docs/12 section 3). Same bytes as tools/recover/arthashastra_recover/crypto.py.
// Blob: 0x01 || nonce (24) || XChaCha20-Poly1305 ciphertext. Associated data names the purpose.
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

/** `nonce` is for test vectors only; leave it out everywhere else. */
export async function lock(key: Uint8Array, plaintext: Uint8Array, ad: Uint8Array, nonce?: Uint8Array): Promise<Uint8Array> {
  const s = await ready();
  if (key.length !== KEY_BYTES) throw new CryptoError("key must be 32 bytes");
  const n = nonce ?? s.randombytes_buf(NONCE_BYTES);
  const body = s.crypto_aead_xchacha20poly1305_ietf_encrypt(plaintext, ad, null, n, key);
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
      ad,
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
  return (text) => sodium.to_hex(sodium.crypto_generichash(32, sodium.from_string(text), key));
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
  return (await ready()).from_hex(text);
}

/** SHA-256 of a UTF-8 text as lower case hex. Used for source_hash of inputs. */
export async function sha256Hex(text: string): Promise<string> {
  const s = await ready();
  return s.to_hex(s.crypto_hash_sha256(s.from_string(text)));
}

export async function toBase64(bytes: Uint8Array): Promise<string> {
  const s = await ready();
  return s.to_base64(bytes, s.base64_variants.ORIGINAL);
}

export async function fromBase64(text: string): Promise<Uint8Array> {
  const s = await ready();
  return s.from_base64(text, s.base64_variants.ORIGINAL);
}
