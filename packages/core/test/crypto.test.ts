import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as c from "../src/crypto/index";

const V = JSON.parse(readFileSync(new URL("../../../fixtures/crypto-vectors.json", import.meta.url), "utf8"));
const params = { opslimit: V.kdf.opslimit as number, memlimit: V.kdf.memlimit as number };
const enc = new TextEncoder();

describe("crypto parity with Python (shared vectors)", () => {
  it("derives the same password keys", async () => {
    const k = await c.derivePasswordKeys(V.kdf.password, await c.fromHex(V.kdf.salt), params);
    expect(await c.hex(k.authKey)).toBe(V.kdf.auth_key);
    expect(await c.hex(k.wrapKey)).toBe(V.kdf.wrap_key);
  });

  it("locks to the same bytes and opens the Python blobs", async () => {
    const wrap = await c.fromHex(V.kdf.wrap_key);
    const dk = await c.fromHex(V.dk);
    const nonce = await c.fromHex(V.nonce);
    expect(await c.hex(await c.lock(wrap, dk, c.AD.dkPassword, nonce))).toBe(V.dk_by_password);
    expect(await c.unlock(wrap, await c.fromHex(V.dk_by_password), c.AD.dkPassword)).toEqual(dk);
    const r = V.record;
    expect(await c.hex(await c.lock(dk, enc.encode(r.plaintext), enc.encode(r.ad), nonce))).toBe(r.blob);
  });

  it("derives the same sub keys and opens the admin seal", async () => {
    const dk = await c.fromHex(V.dk);
    expect(await c.hex(await c.subKey(dk, "search"))).toBe(V.sub_keys.search);
    expect(await c.hex(await c.subKey(dk, "database"))).toBe(V.sub_keys.database);
    const a = V.admin;
    const opened = await c.unsealFromAdmin(await c.fromHex(a.dk_by_admin), await c.fromHex(a.public), await c.fromHex(a.secret));
    expect(opened).toEqual(dk);
  });

  it("normalises the password", async () => {
    const salt = new Uint8Array(16);
    const p = { opslimit: 1, memlimit: 8 * 1024 * 1024 };
    const a = await c.derivePasswordKeys("é", salt, p);
    const b = await c.derivePasswordKeys("é", salt, p);
    expect(a).toEqual(b);
  });
});

describe("crypto behaviour", () => {
  it("refuses wrong key, wrong purpose and damage", async () => {
    const key = await c.randomBytes(32);
    const blob = await c.lock(key, enc.encode("secret"), c.AD.dkPassword);
    const damaged = blob.slice();
    damaged[damaged.length - 1] = (damaged[damaged.length - 1] ?? 0) ^ 1;
    const wrongVersion = blob.slice();
    wrongVersion[0] = 2;
    for (const [k, b, ad] of [
      [await c.randomBytes(32), blob, c.AD.dkPassword],
      [key, blob, c.AD.dkAdmin],
      [key, damaged, c.AD.dkPassword],
      [key, wrongVersion, c.AD.dkPassword],
      [key, new Uint8Array(0), c.AD.dkPassword],
    ] as const) {
      await expect(c.unlock(k, b, ad)).rejects.toBeInstanceOf(c.CryptoError);
    }
  });

  it("makes a different blob every time and round trips", async () => {
    const key = await c.generateDataKey();
    const a = await c.lock(key, enc.encode("x"), enc.encode("ad"));
    const b = await c.lock(key, enc.encode("x"), enc.encode("ad"));
    expect(a).not.toEqual(b);
    expect(new TextDecoder().decode(await c.unlock(key, a, enc.encode("ad")))).toBe("x");
  });

  it("needs the right admin key and a 16 byte salt", async () => {
    const s = await c.ready();
    const one = s.crypto_box_keypair();
    const two = s.crypto_box_keypair();
    const dk = await c.generateDataKey();
    const sealed = await c.sealToAdmin(dk, one.publicKey);
    expect(await c.unsealFromAdmin(sealed, one.publicKey, one.privateKey)).toEqual(dk);
    await expect(c.unsealFromAdmin(sealed, two.publicKey, two.privateKey)).rejects.toBeInstanceOf(c.CryptoError);
    await expect(c.derivePasswordKeys("x", new Uint8Array(3))).rejects.toBeInstanceOf(c.CryptoError);
  });
});
