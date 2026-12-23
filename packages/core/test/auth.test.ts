import { beforeEach, describe, expect, it } from "vitest";
import {
  AuthHttpError,
  BadRecoveryCode,
  MemoryVaultStore,
  WrongPassword,
  beginLogin,
  resealToAdmin,
  WeakKdf,
  beginWith,
  changePassword,
  confirmMatches,
  explain,
  finishLogin,
  passwordProblem,
  pickConfirmPositions,
  recoverWithCode,
  recoveryKeyFromWords,
  signUp,
  splitWords,
  unlockWithPassword,
  type AuthApi,
  type PasswordChangeIn,
  type RecoveryResetIn,
  type SignupIn,
} from "../src/auth/index";
import { AD, derivePasswordKeys, fromBase64, hex, lock, ready, toBase64, unlock, unsealFromAdmin } from "../src/crypto/index";

const FAST = { opslimit: 1, memlimit: 8 * 1024 * 1024 };
const CODE = "123456";

/** The rules of services/arthashastra/api/routers/auth.py, keyed in memory. The server only ever holds
 * what a real one holds: salt, parameters, auth_key and wrapped blobs. */
class FakeServer {
  users = new Map<string, SignupIn & { must_change: boolean; role: string }>();
  bodies: string[] = []; // every request body, for the no-secrets check
  recovery = new Map<string, { mode: string; token: string }>();
  status = "pending";
  private seen(x: unknown): void {
    this.bodies.push(JSON.stringify(x));
  }
  api(): AuthApi {
    return {
      prelogin: async (email) => {
        this.seen({ email });
        const u = this.users.get(email);
        return u ? { kdf_salt: u.kdf_salt, kdf_params: u.kdf_params } : { kdf_salt: "AAAAAAAAAAAAAAAAAAAAAA==", kdf_params: FAST };
      },
      signup: async (b) => {
        this.seen(b);
        if (this.users.has(b.email)) throw new AuthHttpError(409, "This email cannot be used");
        this.users.set(b.email, { ...b, must_change: false, role: this.users.size === 0 ? "admin" : "user" });
        return { user_id: "u1", totp_secret: "JBSWY3DPEHPK3PXP", otpauth_uri: `otpauth://totp/Arthashastra:${b.email}?secret=JBSWY3DPEHPK3PXP`, recovery_codes: ["a-1", "b-2"], role: "admin" };
      },
      login: async (email, key) => {
        this.seen({ email, key });
        const u = this.users.get(email);
        if (!u || u.auth_key !== key) throw new AuthHttpError(401, "Wrong email or password");
        return { pending_token: `p:${email}`, expires_in: 300, methods: ["totp"] };
      },
      secondFactor: async (token, code) => {
        this.seen({ token, code });
        const u = this.users.get(token.slice(2));
        if (!u || code !== CODE) throw new AuthHttpError(401, "Wrong code");
        return {
          access_token: `t:${token.slice(2)}`,
          expires_in: 900,
          recovery_codes_left: 8,
          role: u.role,
          recovery_mode: u.recovery_mode,
          must_change_password: u.must_change,
          kdf_salt: u.kdf_salt,
          kdf_params: u.kdf_params,
          wrapped_keys: { password: u.dk_by_password },
        };
      },
      changePassword: async (token, b: PasswordChangeIn) => {
        this.seen(b);
        const u = this.users.get(token.slice(2));
        if (!u || u.auth_key !== b.current_auth_key) throw new AuthHttpError(401, "Wrong password");
        Object.assign(u, { auth_key: b.auth_key, kdf_salt: b.kdf_salt, kdf_params: b.kdf_params, dk_by_password: b.dk_by_password, must_change: false });
      },
      storeKey: async (token, kind, blob) => {
        this.seen({ kind, blob });
        const u = this.users.get(token.slice(2));
        if (!u || kind !== "admin") throw new AuthHttpError(409, "Not allowed in this recovery mode");
        u.dk_by_admin = blob;
      },
      logout: async () => undefined,
      refresh: async () => {
        throw new AuthHttpError(401, "No session");
      },
      recoveryRequest: async (email) => this.seen({ email }),
      recoveryVerify: async (email, code) => {
        this.seen({ email, code });
        const u = this.users.get(email);
        if (!u || code !== CODE) throw new AuthHttpError(400, "That code did not work. Ask for a new one.");
        this.recovery.set(email, { mode: u.recovery_mode, token: `r:${email}` });
        return u.recovery_mode === "code"
          ? { mode: "code", request_id: null, status_token: null, dk_by_code: u.dk_by_code ?? null, reset_token: `r:${email}` }
          : { mode: "admin", request_id: "req1", status_token: "status-token", dk_by_code: null, reset_token: null };
      },
      recoveryStatus: async () => this.status,
      recoveryReset: async (b: RecoveryResetIn) => {
        this.seen(b);
        const email = b.reset_token.slice(2);
        const u = this.users.get(email);
        if (!u) throw new AuthHttpError(400, "That code did not work");
        Object.assign(u, { auth_key: b.auth_key, kdf_salt: b.kdf_salt, kdf_params: b.kdf_params, dk_by_password: b.dk_by_password });
      },
    };
  }
}

let server: FakeServer;
let api: AuthApi;
let adminPublic: Uint8Array;
let adminSecret: Uint8Array;

beforeEach(async () => {
  server = new FakeServer();
  api = server.api();
  const s = await ready();
  const pair = s.crypto_box_keypair();
  adminPublic = pair.publicKey;
  adminSecret = pair.privateKey;
});

const signupAdminMode = async (email = "asha@example.com", password = "Kolkata@2026-x") =>
  signUp(api, { email, password, recoveryMode: "admin", adminPublicKeyHex: await hex(adminPublic), kdf: FAST });

describe("signup (AC-K1)", () => {
  it("sends salt, parameters, auth_key and wrapped keys, never the password or the Data Key", async () => {
    const password = "Kolkata@2026-x";
    const done = await signUp(api, { email: "Asha@Example.com ", password, recoveryMode: "admin", adminPublicKeyHex: await hex(adminPublic), kdf: FAST });
    const all = server.bodies.join("\n");
    expect(all).not.toContain(password);
    expect(all).not.toContain(await toBase64(done.dk));
    expect(all).not.toContain(await hex(done.dk));
    const sent = server.users.get("asha@example.com")!;
    expect(Object.keys(sent).sort()).toEqual(["auth_key", "dk_by_admin", "dk_by_password", "email", "kdf_params", "kdf_salt", "must_change", "recovery_mode", "role"]);
    expect(done.recoveryCode).toBeNull();
  });
  it("admin mode: the admin key opens dk_by_admin and gets the same DK; the password key opens dk_by_password", async () => {
    const done = await signupAdminMode();
    const sent = server.users.get("asha@example.com")!;
    expect(await unsealFromAdmin(await fromBase64(sent.dk_by_admin!), adminPublic, adminSecret)).toEqual(done.dk);
    expect(await unlock(done.credentials.wrapKey, await fromBase64(sent.dk_by_password), AD.dkPassword)).toEqual(done.dk);
  });
  it("code mode: no admin blob; the 24 words open dk_by_code (AC-K5)", async () => {
    const done = await signUp(api, { email: "b@example.com", password: "Howrah@2027-yy", recoveryMode: "code", kdf: FAST });
    const sent = server.users.get("b@example.com")!;
    expect(sent.dk_by_admin).toBeUndefined();
    expect(done.recoveryCode!.words).toHaveLength(24);
    const key = recoveryKeyFromWords(done.recoveryCode!.words.join(" "));
    expect(await unlock(key, await fromBase64(sent.dk_by_code!), AD.dkCode)).toEqual(done.dk);
  });
  it("admin mode needs the admin public key", async () => {
    await expect(signUp(api, { email: "c@example.com", password: "Howrah@2027-yy", recoveryMode: "admin", kdf: FAST })).rejects.toThrow("admin public key");
  });
});

describe("sign in (AC-K2)", () => {
  it("a second device with the password and the code gets the same Data Key", async () => {
    const first = await signupAdminMode();
    const session = await finishLogin(api, await beginLogin(api, "asha@example.com", "Kolkata@2026-x", FAST), CODE);
    expect(session.dk).toEqual(first.dk);
    expect(session.role).toBe("admin");
    expect(session.vault.email).toBe("asha@example.com");
  });
  it("signup then sign in reuses the derived keys (Argon2 runs once)", async () => {
    const first = await signupAdminMode();
    const session = await finishLogin(api, await beginWith(api, first.credentials), CODE);
    expect(session.dk).toEqual(first.dk);
  });
  it("wrong password, unknown email and wrong code all fail the same way, with no hint which", async () => {
    await signupAdminMode();
    const bad = [beginLogin(api, "asha@example.com", "wrong password 1", FAST), beginLogin(api, "ghost@example.com", "Kolkata@2026-x", FAST)];
    for (const p of bad) {
      const e = await p.catch((x: unknown) => x);
      expect(e).toBeInstanceOf(AuthHttpError);
      expect(explain(e)).toBe("The email, password or code is not right");
    }
    const pending = await beginLogin(api, "asha@example.com", "Kolkata@2026-x", FAST);
    expect(explain(await finishLogin(api, pending, "000000").catch((x: unknown) => x))).toBe("The email, password or code is not right");
  });
  it("accepts a code typed with spaces", async () => {
    await signupAdminMode();
    const s = await finishLogin(api, await beginLogin(api, "asha@example.com", "Kolkata@2026-x", FAST), "123 456");
    expect(s.accessToken).toBeTruthy();
  });
});

describe("local unlock", () => {
  it("opens the data with the password and no network; a wrong password does not", async () => {
    const first = await signupAdminMode();
    const store = new MemoryVaultStore();
    await store.save(first.vault);
    const vault = (await store.load())!;
    expect(await unlockWithPassword(vault, "Kolkata@2026-x")).toEqual(first.dk);
    await expect(unlockWithPassword(vault, "Kolkata@2026-y")).rejects.toBeInstanceOf(WrongPassword);
    expect(JSON.stringify(vault)).not.toContain("Kolkata");
  });
});

describe("change password (AC-K3)", () => {
  it("re-wraps the same DK; the old password stops working; the new one works", async () => {
    const first = await signupAdminMode();
    const session = await finishLogin(api, await beginLogin(api, "asha@example.com", "Kolkata@2026-x", FAST), CODE);
    const next = await changePassword(api, session, "Kolkata@2026-x", "Howrah@2027-zz", FAST);
    expect(next.dk).toEqual(first.dk);
    expect(await unlockWithPassword(next.vault, "Howrah@2027-zz")).toEqual(first.dk);
    await expect(beginLogin(api, "asha@example.com", "Kolkata@2026-x", FAST)).rejects.toBeInstanceOf(AuthHttpError);
    const again = await finishLogin(api, await beginLogin(api, "asha@example.com", "Howrah@2027-zz", FAST), CODE);
    expect(again.dk).toEqual(first.dk);
    const all = server.bodies.join("\n");
    expect(all).not.toContain("Howrah@2027-zz");
  });
  it("a wrong current password is refused before anything is sent", async () => {
    await signupAdminMode();
    const session = await finishLogin(api, await beginLogin(api, "asha@example.com", "Kolkata@2026-x", FAST), CODE);
    const before = server.bodies.length;
    await expect(changePassword(api, session, "not the password", "Howrah@2027-zz", FAST)).rejects.toBeInstanceOf(WrongPassword);
    expect(server.bodies.length).toBe(before);
  });
});

describe("forgot password, admin approves (AC-K4)", () => {
  it("the offline tool re-wraps the DK under a temporary password; the user signs in, is told to change it, and the data stays readable", async () => {
    const first = await signupAdminMode();
    await api.recoveryRequest("asha@example.com");
    const verified = await api.recoveryVerify("asha@example.com", CODE);
    expect(verified.mode).toBe("admin");
    expect(await api.recoveryStatus(verified.request_id!, verified.status_token!)).toBe("pending");
    // What tools/recover does on the admin laptop: unseal the DK, derive keys from a temporary password, wrap again.
    const sent = server.users.get("asha@example.com")!;
    const dk = await unsealFromAdmin(await fromBase64(sent.dk_by_admin!), adminPublic, adminSecret);
    const salt = await fromBase64(sent.kdf_salt);
    const tmp = await derivePasswordKeys("Temp-Pass-7391", salt, FAST);
    Object.assign(sent, { auth_key: await toBase64(tmp.authKey), dk_by_password: await toBase64(await lock(tmp.wrapKey, dk, AD.dkPassword)), must_change: true });
    const session = await finishLogin(api, await beginLogin(api, "asha@example.com", "Temp-Pass-7391", FAST), CODE);
    expect(session.mustChangePassword).toBe(true);
    const done = await changePassword(api, session, "Temp-Pass-7391", "Howrah@2027-zz", FAST);
    expect(done.mustChangePassword).toBe(false);
    expect(done.dk).toEqual(first.dk);
  });
});

describe("forgot password, recovery code (AC-K5)", () => {
  it("24 words open the data and set a new password; a wrong word is caught before anything is sent", async () => {
    const first = await signUp(api, { email: "b@example.com", password: "Howrah@2027-yy", recoveryMode: "code", kdf: FAST });
    await api.recoveryRequest("b@example.com");
    const verified = await api.recoveryVerify("b@example.com", CODE);
    expect(verified.mode).toBe("code");
    const words = first.recoveryCode!.words;
    const typo = [...words.slice(0, 23), words[22] === "abandon" ? "ability" : "abandon"].join(" ");
    const before = server.bodies.length;
    await expect(recoverWithCode(api, verified, typo, "Newpass@2028-k", FAST)).rejects.toBeInstanceOf(BadRecoveryCode);
    await expect(recoverWithCode(api, verified, words.slice(0, 20).join(" "), "Newpass@2028-k", FAST)).rejects.toThrow("all 24 words");
    expect(server.bodies.length).toBe(before);
    await recoverWithCode(api, verified, words.join("  \n").toUpperCase(), "Newpass@2028-k", FAST);
    const session = await finishLogin(api, await beginLogin(api, "b@example.com", "Newpass@2028-k", FAST), CODE);
    expect(session.dk).toEqual(first.dk);
    expect(server.bodies.join("\n")).not.toContain(words.join(" "));
  });
});

describe("recovery code helpers", () => {
  it("splits any typing style", () => {
    expect(splitWords("Abandon, ABILITY\nable  about")).toEqual(["abandon", "ability", "able", "about"]);
  });
  it("asks for three different positions and checks them", () => {
    const p = pickConfirmPositions();
    expect(new Set(p).size).toBe(3);
    expect(p.every((n) => n >= 1 && n <= 24)).toBe(true);
    const words = Array.from({ length: 24 }, (_, i) => `w${i + 1}`);
    expect(confirmMatches(words, [2, 5, 24], ["w2", " W5 ", "w24"])).toBe(true);
    expect(confirmMatches(words, [2, 5, 24], ["w2", "w5", "w23"])).toBe(false);
  });
  it("two fresh codes differ", async () => {
    const a = await signUp(api, { email: "x1@example.com", password: "Howrah@2027-yy", recoveryMode: "code", kdf: FAST });
    const b = await signUp(api, { email: "x2@example.com", password: "Howrah@2027-yy", recoveryMode: "code", kdf: FAST });
    expect(a.recoveryCode!.words).not.toEqual(b.recoveryCode!.words);
  });
});

describe("password rules", () => {
  it("needs 10 characters and refuses the e-mail or one repeated character", () => {
    expect(passwordProblem("short")).toMatch(/10 characters/);
    expect(passwordProblem("aaaaaaaaaaaa")).not.toBeNull();
    expect(passwordProblem("asha@example.com", "asha@example.com")).not.toBeNull();
    expect(passwordProblem("Kolkata@2026")).toBeNull();
  });
});

describe("error text", () => {
  it("has no apostrophes and names no secret", () => {
    for (const e of [new AuthHttpError(401, "x"), new AuthHttpError(429, "x"), new AuthHttpError(403, "x"), new AuthHttpError(409, "x"), new AuthHttpError(500, "x"), new Error("net"), new WrongPassword(), new BadRecoveryCode("One of the words is wrong")]) {
      expect(explain(e)).not.toMatch(/['’]/);
    }
  });
});

describe("recovery code shown before signup", () => {
  it("uses the words the person confirmed, so a signup that stops halfway cannot lock them out", async () => {
    const { newRecoveryCode } = await import("../src/auth/index");
    const code = await newRecoveryCode();
    const done = await signUp(api, { email: "pre@example.com", password: "Howrah@2027-yy", recoveryMode: "code", recoveryCode: code, kdf: FAST });
    expect(done.recoveryCode!.words).toEqual(code.words);
    const sent = server.users.get("pre@example.com")!;
    expect(await unlock(recoveryKeyFromWords(code.words.join(" ")), await fromBase64(sent.dk_by_code!), AD.dkCode)).toEqual(done.dk);
  });
});

describe("a server that cannot be trusted (CR-059)", () => {
  it("nothing derived from the password is sent when the server asks for weaker hashing", async () => {
    await signupAdminMode();
    const real = { ...api };
    for (const weak of [{ opslimit: 1, memlimit: 64 * 1024 * 1024 }, { opslimit: 3, memlimit: 8 * 1024 * 1024 }, { opslimit: NaN, memlimit: NaN }]) {
      const before = server.bodies.length;
      const lying: AuthApi = { ...real, prelogin: async () => ({ kdf_salt: "AAAAAAAAAAAAAAAAAAAAAA==", kdf_params: weak }) };
      await expect(beginLogin(lying, "asha@example.com", "Kolkata@2026-x")).rejects.toBeInstanceOf(WeakKdf);
      expect(server.bodies.length).toBe(before);
    }
  });

  it("a new admin recovery key replaces the copy sealed to the old one", async () => {
    await signupAdminMode();
    const session = await finishLogin(api, await beginLogin(api, "asha@example.com", "Kolkata@2026-x", FAST), CODE);
    const fresh = (await ready()).crypto_box_keypair();
    expect(await resealToAdmin(api, session, await hex(fresh.publicKey))).toBe(true);
    const stored = await fromBase64(server.users.get("asha@example.com")!.dk_by_admin!);
    expect(await unsealFromAdmin(stored, fresh.publicKey, fresh.privateKey)).toEqual(session.dk);
    await expect(unsealFromAdmin(stored, adminPublic, adminSecret)).rejects.toThrow();
  });

  it("never gives the admin a copy in Only I can recover mode, or before a temporary password is changed", async () => {
    await signupAdminMode();
    const session = await finishLogin(api, await beginLogin(api, "asha@example.com", "Kolkata@2026-x", FAST), CODE);
    const key = await hex(adminPublic);
    const before = server.bodies.length;
    expect(await resealToAdmin(api, { ...session, recoveryMode: "code" }, key)).toBe(false);
    expect(await resealToAdmin(api, { ...session, mustChangePassword: true }, key)).toBe(false);
    expect(await resealToAdmin(api, session, "")).toBe(false);
    expect(server.bodies.length).toBe(before);
  });
});
