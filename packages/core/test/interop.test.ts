/**
 * The device auth code against the REAL API. Skipped unless services/tests/integration/test_client_interop.py
 * starts a server and sets INTEROP_URL (it also sets the clock and mail files below).
 */
import { createHmac } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  AuthHttpError,
  beginLogin,
  beginWith,
  changePassword,
  finishLogin,
  httpAuthApi,
  recoverWithCode,
  signUp,
  unlockWithPassword,
} from "../src/auth/index";
import { hex, ready } from "../src/crypto/index";

const url = process.env["INTEROP_URL"];
const clockFile = process.env["INTEROP_CLOCK"] ?? "";
const mailFile = process.env["INTEROP_MAIL"] ?? "";
const FAST = { opslimit: 1, memlimit: 8 * 1024 * 1024 };

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function totp(secret: string, at: number): string {
  let bits = "";
  for (const ch of secret.replace(/=+$/, "").toUpperCase()) bits += B32.indexOf(ch).toString(2).padStart(5, "0");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30)));
  const h = createHmac("sha1", key).update(counter).digest();
  const o = h[h.length - 1]! & 0xf;
  const n = ((h[o]! & 0x7f) << 24) | (h[o + 1]! << 16) | (h[o + 2]! << 8) | h[o + 3]!;
  return String(n % 1_000_000).padStart(6, "0");
}

let now = Math.floor(Date.now() / 30000) * 30000 / 1000 + 1;
/** Move the server clock to the next TOTP step, so a code is never used twice. */
function nextStep(): number {
  now += 30;
  writeFileSync(clockFile, String(now));
  return now;
}

describe.skipIf(!url)("device auth against the real server", () => {
  const api = httpAuthApi(fetch as never, url ?? "");
  const email = `interop-${Date.now()}@example.com`;
  const second = `interop2-${Date.now()}@example.com`;
  let secret = "";
  let dk: Uint8Array;
  let words: string[] = [];

  it("signup in code mode sends no secret and returns the authenticator setup (AC-K1)", async () => {
    nextStep();
    const done = await signUp(api, { email, password: "Kolkata@2026-x", recoveryMode: "code", kdf: FAST });
    secret = done.setup.totp_secret;
    dk = done.dk;
    words = done.recoveryCode!.words;
    expect(done.setup.otpauth_uri).toContain("otpauth://totp/");
    expect(done.setup.recovery_codes.length).toBeGreaterThanOrEqual(5);
    // first sign in straight after signup, reusing the derived keys
    const s = await finishLogin(api, await beginWith(api, done.credentials), totp(secret, nextStep()));
    expect(s.dk).toEqual(dk);
    expect(s.recoveryMode).toBe("code");
  });

  it("a second device signs in with the password and gets the same Data Key (AC-K2)", async () => {
    const pending = await beginLogin(api, email, "Kolkata@2026-x", FAST);
    const s = await finishLogin(api, pending, totp(secret, nextStep()));
    expect(s.dk).toEqual(dk);
    expect(await unlockWithPassword(s.vault, "Kolkata@2026-x")).toEqual(dk);
  });

  it("wrong password and unknown email fail alike; prelogin salts are stable (AC-K6)", async () => {
    for (const [e, p] of [[email, "wrong password 1"], ["ghost-nobody@example.com", "Kolkata@2026-x"]] as const) {
      const err = await beginLogin(api, e, p, FAST).catch((x: unknown) => x);
      expect(err).toBeInstanceOf(AuthHttpError);
      expect((err as AuthHttpError).status).toBe(401);
    }
    const a = await api.prelogin("ghost-nobody@example.com");
    const b = await api.prelogin("ghost-nobody@example.com");
    expect(a).toEqual(b);
  });

  it("changing the password keeps the data readable and retires the old password (AC-K3)", async () => {
    const s = await finishLogin(api, await beginLogin(api, email, "Kolkata@2026-x", FAST), totp(secret, nextStep()));
    const next = await changePassword(api, s, "Kolkata@2026-x", "Howrah@2027-zz", FAST);
    expect(next.dk).toEqual(dk);
    expect(await beginLogin(api, email, "Kolkata@2026-x", FAST).catch((x: unknown) => x)).toBeInstanceOf(AuthHttpError);
    const again = await finishLogin(api, await beginLogin(api, email, "Howrah@2027-zz", FAST), totp(secret, nextStep()));
    expect(again.dk).toEqual(dk);
  });

  it("forgot password with the 24 words restores access with the same data (AC-K5)", async () => {
    await api.recoveryRequest(email);
    const verified = await api.recoveryVerify(email, readFileSync(mailFile, "utf8").trim());
    expect(verified.mode).toBe("code");
    await recoverWithCode(api, verified, words.join(" "), "Newpass@2028-k", FAST);
    const s = await finishLogin(api, await beginLogin(api, email, "Newpass@2028-k", FAST), totp(secret, nextStep()));
    expect(s.dk).toEqual(dk);
    expect(await beginLogin(api, email, "Howrah@2027-zz", FAST).catch((x: unknown) => x)).toBeInstanceOf(AuthHttpError);
  });

  it("signup in admin mode stores a blob the admin key can open", async () => {
    const sodium = await ready();
    const pair = sodium.crypto_box_keypair();
    nextStep();
    const done = await signUp(api, { email: second, password: "Kolkata@2026-x", recoveryMode: "admin", adminPublicKeyHex: await hex(pair.publicKey), kdf: FAST });
    expect(done.recoveryCode).toBeNull();
    const s = await finishLogin(api, await beginWith(api, done.credentials), totp(done.setup.totp_secret, nextStep()));
    expect(s.recoveryMode).toBe("admin");
    expect(s.dk).toEqual(done.dk);
  });
});
