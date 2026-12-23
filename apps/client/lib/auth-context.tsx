import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  beginLogin,
  beginWith,
  changePassword as changePasswordFlow,
  finishLogin,
  httpAuthApi,
  recoverWithCode as recoverWithCodeFlow,
  refreshSession,
  resealToAdmin,
  signUp as signUpFlow,
  unlockWithPassword,
  type AuthApi,
  type PendingLogin,
  type RecoveryCode,
  type RecoveryVerifiedOut,
  type Session,
  type SignedUp,
  type Vault,
} from "@arthashastra/core/src/auth/index";
import { ADMIN_PUBLIC_KEY, API_URL } from "./config";
import { biometrics } from "./biometrics";
import { disableBackground } from "./background";
import { freshToken } from "./fresh-token";
import { kv } from "./kv";
import { vaultStore } from "./vault-store";

export type Status = "loading" | "signed-out" | "locked" | "signed-in";

export interface SignupDraft {
  email: string;
  password: string;
}

interface Auth {
  status: Status;
  session: Session | null;
  vault: Vault | null;
  /** Set after signup until the first code is accepted: shows the authenticator setup. */
  signedUp: SignedUp | null;
  pending: PendingLogin | null;
  verified: RecoveryVerifiedOut | null;
  draft: SignupDraft | null;
  adminKeySet: boolean;
  setDraft(d: SignupDraft | null): void;
  signUp(mode: "admin" | "code", code?: RecoveryCode): Promise<void>;
  confirmSetup(code: string): Promise<void>;
  signIn(email: string, password: string): Promise<void>;
  verifyCode(code: string): Promise<void>;
  unlock(password: string): Promise<void>;
  /** With the Data Key from the fingerprint (Android). */
  unlockWithKey(dk: Uint8Array): Promise<void>;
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

export function AuthProvider({ children, api: injected }: { children: ReactNode; api?: AuthApi }) {
  const api = useMemo(() => injected ?? httpAuthApi(fetch as never, API_URL), [injected]);
  const [status, setStatus] = useState<Status>("loading");
  const [session, setSession] = useState<Session | null>(null);
  const [vault, setVault] = useState<Vault | null>(null);
  const [signedUp, setSignedUp] = useState<SignedUp | null>(null);
  const [pending, setPending] = useState<PendingLogin | null>(null);
  const [verified, setVerified] = useState<RecoveryVerifiedOut | null>(null);
  const [draft, setDraft] = useState<SignupDraft | null>(null);
  const requestEmail = useRef("");

  useEffect(() => {
    void vaultStore.load().then((v) => {
      setVault(v);
      setStatus(v ? "locked" : "signed-out");
    });
  }, []);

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
    setVault(s.vault);
    setSession(s);
    setPending(null);
    setStatus("signed-in");
    void keepAdminKeyCurrent(s).catch(() => undefined);
  }, [keepAdminKeyCurrent]);

  /** A local unlock: the Data Key opens the data; the access token is refreshed if the network allows. */
  const openWith = useCallback(
    async (dk: Uint8Array) => {
      if (!vault) throw new Error("Sign in again");
      const token = (await refreshSession(api).catch(() => null)) ?? "";
      setSession({ accessToken: token, dk, role: vault.role ?? "user", recoveryMode: vault.recoveryMode ?? "admin", mustChangePassword: false, recoveryCodesLeft: null, vault });
      setStatus("signed-in");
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
        setSignedUp(done);
        setDraft(null);
      },
      async confirmSetup(code) {
        if (!signedUp) throw new Error("Start again from the first step");
        const next = await finishLogin(api, await beginWith(api, signedUp.credentials), code);
        setSignedUp(null);
        await open(next);
      },
      async signIn(email, password) {
        setPending(await beginLogin(api, email, password));
      },
      async verifyCode(code) {
        if (!pending) throw new Error("Sign in again");
        await open(await finishLogin(api, pending, code));
      },
      async unlock(password) {
        if (!vault) throw new Error("Sign in again");
        await openWith(await unlockWithPassword(vault, password));
      },
      async unlockWithKey(dk) {
        await openWith(dk);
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
          // offline: the local sign out still happens
        }
        if (vault) await biometrics.disable(vault.email);
        await disableBackground().catch(() => undefined);
        await vaultStore.clear();
        setSession(null);
        setVault(null);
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
    [status, session, vault, signedUp, pending, verified, draft, api, open, openWith],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): Auth {
  const v = useContext(Ctx);
  if (!v) throw new Error("AuthProvider is missing");
  return v;
}
