/**
 * Device side of docs/12: signup, sign in, password change, recovery. The password and the Data Key
 * (DK) stay in this file's memory; only salt, parameters, auth_key and wrapped keys are sent (AC-K1).
 */
import {
  AD,
  DEFAULT_KDF,
  CryptoError,
  SALT_BYTES,
  derivePasswordKeys,
  fromBase64,
  fromHex,
  generateDataKey,
  lock,
  randomBytes,
  sealToAdmin,
  toBase64,
  unlock,
  type KdfParams,
} from "../crypto/index";
import { AuthHttpError, type AuthApi, type PendingOut, type RecoveryVerifiedOut, type SignupOut } from "./api";
import { BadRecoveryCode, newRecoveryCode, recoveryKeyFromWords, type RecoveryCode } from "./recovery-code";

/** What a device keeps to open its data offline. All of it is ciphertext or public: safe on disk. */
export interface Vault {
  email: string;
  kdfSalt: string;
  kdfParams: KdfParams;
  dkByPassword: string;
  /** Not secret. Lets a local unlock know the account type without the network. */
  role?: string;
  recoveryMode?: "admin" | "code";
}

export interface Session {
  accessToken: string;
  dk: Uint8Array;
  role: string;
  recoveryMode: "admin" | "code";
  mustChangePassword: boolean;
  recoveryCodesLeft: number | null;
  vault: Vault;
}

export interface VaultStore {
  load(): Promise<Vault | null>;
  save(vault: Vault): Promise<void>;
  clear(): Promise<void>;
}

export class MemoryVaultStore implements VaultStore {
  private v: Vault | null = null;
  async load(): Promise<Vault | null> {
    return this.v;
  }
  async save(vault: Vault): Promise<void> {
    this.v = vault;
  }
  async clear(): Promise<void> {
    this.v = null;
  }
}

export class WrongPassword extends Error {
  constructor() {
    super("That password does not open your data");
  }
}

/** The server asked for a weaker password hash than this app uses. A stolen or changed server could do that to
 * make the auth_key it receives cheap to guess the password from, so nothing derived from the password is sent. */
export class WeakKdf extends Error {
  constructor() {
    super("This server asked for weaker password protection than the app allows. Nothing was sent. Tell the admin");
  }
}

/** Every account has been made with DEFAULT_KDF or stronger (this app and the recovery tool). */
export function assertStrongKdf(params: KdfParams, floor: KdfParams = DEFAULT_KDF): void {
  if (!(params.opslimit >= floor.opslimit && params.memlimit >= floor.memlimit)) throw new WeakKdf();
}

export const normaliseEmail = (email: string): string => email.trim().toLowerCase();

/** Keys derived from the password; kept only until the sign in finishes. */
export interface Credentials {
  email: string;
  authKey: Uint8Array;
  wrapKey: Uint8Array;
}

export interface SignedUp {
  setup: SignupOut;
  /** Shown once, only in "Only I can recover" mode. */
  recoveryCode: RecoveryCode | null;
  credentials: Credentials;
  dk: Uint8Array;
  vault: Vault;
}

export interface SignUpInput {
  email: string;
  password: string;
  recoveryMode: "admin" | "code";
  /** The admin X25519 public key, hex. Required in "admin" mode. */
  adminPublicKeyHex?: string;
  /** "code" mode: the words the person has already seen and confirmed. Made here if left out. */
  recoveryCode?: RecoveryCode;
  kdf?: KdfParams;
}

export async function signUp(api: AuthApi, input: SignUpInput): Promise<SignedUp> {
  const email = normaliseEmail(input.email);
  const kdf = input.kdf ?? DEFAULT_KDF;
  const salt = await randomBytes(SALT_BYTES);
  const keys = await derivePasswordKeys(input.password, salt, kdf);
  const dk = await generateDataKey();
  const dkByPassword = await toBase64(await lock(keys.wrapKey, dk, AD.dkPassword));
  let dkByAdmin: string | undefined;
  let dkByCode: string | undefined;
  let recoveryCode: RecoveryCode | null = null;
  if (input.recoveryMode === "admin") {
    if (!input.adminPublicKeyHex) throw new Error("The admin public key is not set up");
    dkByAdmin = await toBase64(await sealToAdmin(dk, await fromHex(input.adminPublicKeyHex)));
  } else {
    recoveryCode = input.recoveryCode ?? (await newRecoveryCode());
    dkByCode = await toBase64(await lock(recoveryCode.key, dk, AD.dkCode));
  }
  const kdfSalt = await toBase64(salt);
  const setup = await api.signup({
    email,
    kdf_salt: kdfSalt,
    kdf_params: kdf,
    auth_key: await toBase64(keys.authKey),
    dk_by_password: dkByPassword,
    ...(dkByAdmin ? { dk_by_admin: dkByAdmin } : {}),
    ...(dkByCode ? { dk_by_code: dkByCode } : {}),
    recovery_mode: input.recoveryMode,
  });
  return {
    setup,
    recoveryCode,
    credentials: { email, ...keys },
    dk,
    vault: { email, kdfSalt, kdfParams: kdf, dkByPassword },
  };
}

/** "ended": the server says this sign in is over (30 days after the last code, or ended from another device), so the
 * password and a code are needed. "unknown": no answer that says so, such as no connection; never a reason to lock out. */
export type Renewal = { state: "open"; token: string } | { state: "ended" } | { state: "unknown" };

export async function renewSession(api: AuthApi): Promise<Renewal> {
  try {
    return { state: "open", token: (await api.refresh()).access_token };
  } catch (e) {
    return { state: e instanceof AuthHttpError && e.status === 401 ? "ended" : "unknown" };
  }
}

/** A bearer token for the session cookie, when the browser still has one (after unlocking offline). */
export async function refreshSession(api: AuthApi): Promise<string | null> {
  const r = await renewSession(api);
  return r.state === "open" ? r.token : null;
}

export interface PendingLogin {
  email: string;
  pendingToken: string;
  methods: PendingOut["methods"];
  wrapKey: Uint8Array;
}

/** Step 1: prove the password with auth_key. The server answers "second factor needed" or a generic failure. */
export async function beginLogin(api: AuthApi, emailIn: string, password: string, floor: KdfParams = DEFAULT_KDF): Promise<PendingLogin> {
  const email = normaliseEmail(emailIn);
  const pre = await api.prelogin(email);
  assertStrongKdf(pre.kdf_params, floor);
  const keys = await derivePasswordKeys(password, await fromBase64(pre.kdf_salt), pre.kdf_params);
  return beginWith(api, { email, ...keys });
}

/** Same, with keys already derived (right after signup, so Argon2 runs once). */
export async function beginWith(api: AuthApi, c: Credentials): Promise<PendingLogin> {
  const out = await api.login(c.email, await toBase64(c.authKey));
  return { email: c.email, pendingToken: out.pending_token, methods: out.methods, wrapKey: c.wrapKey };
}

/** Step 2: the authenticator code (or a recovery code). Unwraps the DK with the password key. */
export async function finishLogin(api: AuthApi, pending: PendingLogin, code: string): Promise<Session> {
  const t = await api.secondFactor(pending.pendingToken, code.replace(/\s+/g, ""));
  const wrapped = t.wrapped_keys["password"];
  if (!wrapped || !t.kdf_salt || !t.kdf_params) throw new AuthHttpError(502, "The server did not send your key");
  let dk: Uint8Array;
  try {
    dk = await unlock(pending.wrapKey, await fromBase64(wrapped), AD.dkPassword);
  } catch (e) {
    if (e instanceof CryptoError) throw new WrongPassword();
    throw e;
  }
  return {
    accessToken: t.access_token,
    dk,
    role: t.role,
    recoveryMode: t.recovery_mode,
    mustChangePassword: t.must_change_password,
    recoveryCodesLeft: t.recovery_codes_left,
    vault: { email: pending.email, kdfSalt: t.kdf_salt, kdfParams: t.kdf_params, dkByPassword: wrapped, role: t.role, recoveryMode: t.recovery_mode },
  };
}

/** Open the data on this device with the password alone (no network): the unlock screen. */
export async function unlockWithPassword(vault: Vault, password: string): Promise<Uint8Array> {
  const keys = await derivePasswordKeys(password, await fromBase64(vault.kdfSalt), vault.kdfParams);
  try {
    return await unlock(keys.wrapKey, await fromBase64(vault.dkByPassword), AD.dkPassword);
  } catch (e) {
    if (e instanceof CryptoError) throw new WrongPassword();
    throw e;
  }
}

/** New salt, new keys, DK locked again. Data is not re-encrypted (AC-K3). */
export async function changePassword(api: AuthApi, session: Session, current: string, next: string, kdf: KdfParams = DEFAULT_KDF): Promise<Session> {
  const old = await derivePasswordKeys(current, await fromBase64(session.vault.kdfSalt), session.vault.kdfParams);
  try {
    await unlock(old.wrapKey, await fromBase64(session.vault.dkByPassword), AD.dkPassword);
  } catch {
    throw new WrongPassword();
  }
  const salt = await randomBytes(SALT_BYTES);
  const fresh = await derivePasswordKeys(next, salt, kdf);
  const dkByPassword = await toBase64(await lock(fresh.wrapKey, session.dk, AD.dkPassword));
  const kdfSalt = await toBase64(salt);
  await api.changePassword(session.accessToken, {
    current_auth_key: await toBase64(old.authKey),
    auth_key: await toBase64(fresh.authKey),
    kdf_salt: kdfSalt,
    kdf_params: kdf,
    dk_by_password: dkByPassword,
  });
  return { ...session, mustChangePassword: false, vault: { ...session.vault, kdfSalt, kdfParams: kdf, dkByPassword } };
}

/** Lock the Data Key to the admin key this app was built with, replacing the copy sealed to an earlier one
 * (docs/07, admin key rotation). The server takes it only from a sign in of the last few minutes. */
export async function resealToAdmin(api: AuthApi, session: Session, adminPublicKeyHex: string): Promise<boolean> {
  if (session.recoveryMode !== "admin" || session.mustChangePassword || !adminPublicKeyHex) return false;
  const blob = await toBase64(await sealToAdmin(session.dk, await fromHex(adminPublicKeyHex)));
  await api.storeKey(session.accessToken, "admin", blob);
  return true;
}

/** The auth key for a password, after checking locally that it really opens the Data Key.
 * Deleting the account sends it, so a wrong password stops here and nothing is sent. */
export async function confirmPassword(vault: Vault, password: string): Promise<string> {
  const keys = await derivePasswordKeys(password, await fromBase64(vault.kdfSalt), vault.kdfParams);
  try {
    await unlock(keys.wrapKey, await fromBase64(vault.dkByPassword), AD.dkPassword);
  } catch {
    throw new WrongPassword();
  }
  return toBase64(keys.authKey);
}

/** Forgot password, "Only I can recover": the 24 words open dk_by_code, then a new password is set. */
export async function recoverWithCode(api: AuthApi, verified: RecoveryVerifiedOut, words: string, newPassword: string, kdf: KdfParams = DEFAULT_KDF): Promise<void> {
  if (verified.mode !== "code" || !verified.dk_by_code || !verified.reset_token) throw new Error("This account does not use a recovery code");
  const key = recoveryKeyFromWords(words);
  let dk: Uint8Array;
  try {
    dk = await unlock(key, await fromBase64(verified.dk_by_code), AD.dkCode);
  } catch {
    throw new BadRecoveryCode("That code does not open your data");
  }
  const salt = await randomBytes(SALT_BYTES);
  const fresh = await derivePasswordKeys(newPassword, salt, kdf);
  await api.recoveryReset({
    reset_token: verified.reset_token,
    auth_key: await toBase64(fresh.authKey),
    kdf_salt: await toBase64(salt),
    kdf_params: kdf,
    dk_by_password: await toBase64(await lock(fresh.wrapKey, dk, AD.dkPassword)),
  });
}

/** A sentence for each failure, with no apostrophes, that never says which part was wrong. */
export function explain(err: unknown): string {
  if (err instanceof WrongPassword) return err.message;
  if (err instanceof BadRecoveryCode || err instanceof WeakKdf) return err.message;
  if (err instanceof AuthHttpError) {
    if (err.status === 401) return "The email, password or code is not right";
    if (err.status === 429) return "Too many tries. Wait a minute and try again";
    if (err.status === 403) return "Sign up is closed on this server";
    if (err.status === 409) return "This email cannot be used";
    if (err.status === 400) return err.message;
    if (err.status >= 500) return "The server had a problem. Try again in a moment";
    return err.message;
  }
  // Anything that is not an answer from the server (a network failure, or a crypto failure on this device) lands here.
  console.warn("auth: unexpected error", err instanceof Error ? `${err.name}: ${err.message}` : String(err));
  return "Cannot reach the server. Check your connection";
}
