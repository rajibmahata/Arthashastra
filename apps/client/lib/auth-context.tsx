import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AuthHttpError,
  WeakKdf,
  beginLogin,
  beginWith,
  changePassword as changePasswordFlow,
  finishLogin,
  httpAuthApi,
  recoverWithCode as recoverWithCodeFlow,
  resealToAdmin,
  signUp as signUpFlow,
  unlockWithPassword,
  type AuthApi,
  type Credentials,
  type PendingLogin,
  type RecoveryCode,
  type RecoveryVerifiedOut,
  type Session,
  type SignupOut,
  type Vault,
} from "@arthashastra/core/src/auth/index";
import { ADMIN_PUBLIC_KEY, API_URL } from "./config";
import { biometrics } from "./biometrics";
import { disableBackground } from "./background";
import { clearPlanned } from "./notifier";
import { freshToken, renewOnce } from "./fresh-token";
import { kv } from "./kv";
import { accountApi } from "@arthashastra/core/src/account/index";
import { replaceRemovedDevice } from "./sync-link";
import { unfinishedSetup } from "./unfinished-setup";
import { vaultStore } from "./vault-store";

export type Status = "loading" | "signed-out" | "locked" | "signed-in";

/** What an unlock led to: the app is open, or a code from the authenticator is needed first. */
export type Unlocked = "open" | "code";

export interface SignupDraft {
  email: string;
  password: string;
}

/** A new account until its authenticator is linked and its backup codes are saved. */
export interface NewAccount {
  email: string;
  setup: SignupOut;
  /** Null after the app was closed in between: the password is asked again. */
  credentials: Credentials | null;
}

interface Auth {
  status: Status;
  session: Session | null;
  vault: Vault | null;
  /** Set after signup until the setup is finished: shows the authenticator steps. */
  signedUp: NewAccount | null;
  pending: PendingLogin | null;
  verified: RecoveryVerifiedOut | null;
  draft: SignupDraft | null;
  adminKeySet: boolean;
  setDraft(d: SignupDraft | null): void;
  signUp(mode: "admin" | "code", code?: RecoveryCode): Promise<void>;
  /** Checks the first code. The app opens only at finishSetup, so the backup codes can be shown first. */
  confirmSetup(code: string, password?: string): Promise<void>;
  finishSetup(): Promise<void>;
  signIn(email: string, password: string): Promise<void>;
  verifyCode(code: string): Promise<void>;
  /** The server ended this sign in (30 days after the last code, or from another device): the password and a code are needed. */
  codeDue: boolean;
  unlock(password: string): Promise<Unlocked>;
  /** With the Data Key from the fingerprint (Android). */
  unlockWithKey(dk: Uint8Array): Promise<Unlocked>;
  changePassword(current: string, next: string): Promise<void>;
  lock(): void;
  signOut(): Promise<void>;
  recoveryRequest(email: string): Promise<void>;
  recoveryVerify(email: string, code: string): Promise<RecoveryVerifiedOut>;
  recoveryStatus(): Promise<string>;
  recoverWithCode(words: string, password: string): Promise<void>;
  clearRecovery(): void;
}

const Ctx = createContext<Auth | null>(null);

/** Set when a sign out could not reach the server. */
const LOGOUT_WAITING = "arthashastra.logout.waiting";
/** How long signing in waits to hear whether this device was removed. */
const DEVICE_CHECK_MS = 5_000;

export function AuthProvider({ children, api: injected }: { children: ReactNode; api?: AuthApi }) {
  const api = useMemo(() => injected ?? httpAuthApi(fetch as never, API_URL), [injected]);
  const [status, setStatus] = useState<Status>("loading");
  const [session, setSession] = useState<Session | null>(null);
  const [vault, setVault] = useState<Vault | null>(null);
  const [signedUp, setSignedUp] = useState<NewAccount | null>(null);
  const accepted = useRef<Session | null>(null);
  const [pending, setPending] = useState<PendingLogin | null>(null);
  const [verified, setVerified] = useState<RecoveryVerifiedOut | null>(null);
  const [draft, setDraft] = useState<SignupDraft | null>(null);
  const [codeDue, setCodeDue] = useState(false);
  const requestEmail = useRef("");

  useEffect(() => {
    void vaultStore.load().catch(() => null).then(async (v) => {
      setVault(v);
      if (!v) {
        const left = await unfinishedSetup.load(Date.now()).catch(() => null);
        if (left) setSignedUp({ email: left.email, setup: left.setup, credentials: null });
      }
      setStatus(v ? "locked" : "signed-out");
      // Signed out without a connection: the server has not heard yet, so the session is ended now.
      if (!v && (await kv.get(LOGOUT_WAITING))) {
        await api.logout();
        await kv.remove(LOGOUT_WAITING);
      }
    }).catch(() => undefined);
  }, [api]);

  /** After a sign in: if this app was built with another admin recovery key than the one used last, seal to the new
   * one. Best effort: a failure is tried again at the next sign in, and never keeps the person out. */
  const keepAdminKeyCurrent = useCallback(
    async (s: Session) => {
      const mark = `arthashastra.adminkey.${s.vault.email}`;
      if (!ADMIN_PUBLIC_KEY || (await kv.get(mark)) === ADMIN_PUBLIC_KEY) return;
      if (await resealToAdmin(api, s, ADMIN_PUBLIC_KEY)) await kv.set(mark, ADMIN_PUBLIC_KEY);
    },
    [api],
  );

  const open = useCallback(async (s: Session) => {
    await vaultStore.save(s.vault);
    await kv.remove(LOGOUT_WAITING).catch(() => undefined); // this sign in replaced the old session
    await unfinishedSetup.finished(s.vault.email).catch(() => undefined);
    setSignedUp((left) => (left?.email === s.vault.email ? null : left));
    setVault(s.vault);
    setSession(s);
    setPending(null);
    setCodeDue(false);
    setStatus("signed-in");
    void keepAdminKeyCurrent(s).catch(() => undefined);
  }, [keepAdminKeyCurrent]);

  /**
   * A local unlock: the Data Key opens the data; the access token is refreshed if the network allows.
   * When the server says that the sign in is over, the app stays locked until a code is given. Without a connection it
   * opens as before: the data is on this device, nothing syncs, and the next unlock with a connection asks.
   */
  const openWith = useCallback(
    async (dk: Uint8Array, password?: string): Promise<Unlocked> => {
      if (!vault) throw new Error("Sign in again");
      const renewed = await renewOnce(api);
      if (renewed.state === "ended") {
        setCodeDue(true);
        if (password !== undefined) setPending(await beginLogin(api, vault.email, password));
        return "code";
      }
      const token = renewed.state === "open" ? renewed.token : "";
      setSession({ accessToken: token, dk, role: vault.role ?? "user", recoveryMode: vault.recoveryMode ?? "admin", mustChangePassword: false, recoveryCodesLeft: null, vault });
      setStatus("signed-in");
      return "open";
    },
    [api, vault],
  );

  const value = useMemo<Auth>(
    () => ({
      status,
      session,
      vault,
      signedUp,
      pending,
      verified,
      draft,
      codeDue,
      adminKeySet: ADMIN_PUBLIC_KEY.length > 0,
      setDraft,
      async signUp(mode, code) {
        if (!draft) throw new Error("Start again from the first step");
        const done = await signUpFlow(api, {
          email: draft.email,
          password: draft.password,
          recoveryMode: mode,
          adminPublicKeyHex: ADMIN_PUBLIC_KEY,
          ...(code ? { recoveryCode: code } : {}),
        });
        // Best effort: without it the setup still works as long as the app is not closed in between.
        await unfinishedSetup.save(done.credentials.email, done.setup, Date.now()).catch(() => undefined);
        accepted.current = null;
        setSignedUp({ email: done.credentials.email, setup: done.setup, credentials: done.credentials });
        setDraft(null);
      },
      async confirmSetup(code, password) {
        if (!signedUp) throw new Error("Start again from the first step");
        const begun = signedUp.credentials ? await beginWith(api, signedUp.credentials) : await beginLogin(api, signedUp.email, password ?? "");
        accepted.current = await finishLogin(api, begun, code);
      },
      async finishSetup() {
        const next = accepted.current;
        if (!next) throw new Error("Type the code from the app first");
        await open(next);
        accepted.current = null;
      },
      async signIn(email, password) {
        setPending(await beginLogin(api, email, password));
      },
      async verifyCode(code) {
        if (!pending) throw new Error("Sign in again");
        const s = await finishLogin(api, pending, code);
        // Best effort: without an answer the app opens, and says "removed" if that is what stops the sync.
        let waiting = true;
        const check = replaceRemovedDevice(s.vault.email, () => accountApi(fetch as never, API_URL, async () => s.accessToken).devices(), () => waiting).catch(() => undefined);
        await Promise.race([check, new Promise((done) => setTimeout(done, DEVICE_CHECK_MS))]);
        waiting = false;
        await open(s);
      },
      async unlock(password) {
        if (!vault) throw new Error("Sign in again");
        if (codeDue) {
          // Straight to the server: the password may have been changed on another device.
          try {
            setPending(await beginLogin(api, vault.email, password));
            return "code";
          } catch (e) {
            if (e instanceof AuthHttpError || e instanceof WeakKdf) throw e;
          }
        }
        return openWith(await unlockWithPassword(vault, password), password);
      },
      async unlockWithKey(dk) {
        return openWith(dk);
      },
      async changePassword(current, next) {
        if (!session) throw new Error("Sign in again");
        await open(await changePasswordFlow(api, { ...session, accessToken: await freshToken(session) }, current, next));
      },
      lock() {
        setSession(null);
        setStatus(vault ? "locked" : "signed-out");
      },
      async signOut() {
        try {
          await api.logout();
        } catch {
          // Offline: the local sign out still happens, and the server is told at the next start.
          await kv.set(LOGOUT_WAITING, "1").catch(() => undefined);
        }
        if (vault) await biometrics.disable(vault.email);
        await disableBackground().catch(() => undefined);
        await clearPlanned().catch(() => undefined);
        await vaultStore.clear();
        setSession(null);
        setVault(null);
        setPending(null);
        setCodeDue(false);
        setVerified(null);
        setStatus("signed-out");
      },
      async recoveryRequest(email) {
        requestEmail.current = email;
        await api.recoveryRequest(email);
      },
      async recoveryVerify(email, code) {
        const out = await api.recoveryVerify(email, code);
        setVerified(out);
        return out;
      },
      async recoveryStatus() {
        if (!verified?.request_id || !verified.status_token) throw new Error("Start again");
        return api.recoveryStatus(verified.request_id, verified.status_token);
      },
      async recoverWithCode(words, password) {
        if (!verified) throw new Error("Start again");
        await recoverWithCodeFlow(api, verified, words, password);
        setVerified(null);
      },
      clearRecovery() {
        setVerified(null);
      },
    }),
    [status, session, vault, signedUp, pending, verified, draft, codeDue, api, open, openWith],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): Auth {
  const v = useContext(Ctx);
  if (!v) throw new Error("AuthProvider is missing");
  return v;
}
