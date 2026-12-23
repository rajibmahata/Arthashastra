/** /auth, /keys and /recovery over HTTP (docs/04). Field names follow services/arthashastra/api/schemas/auth.py. */

export class AuthHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface KdfParamsWire {
  opslimit: number;
  memlimit: number;
}

export interface PreloginOut {
  kdf_salt: string;
  kdf_params: KdfParamsWire;
}
export interface SignupIn {
  email: string;
  kdf_salt: string;
  kdf_params: KdfParamsWire;
  auth_key: string;
  dk_by_password: string;
  dk_by_admin?: string;
  dk_by_code?: string;
  recovery_mode: "admin" | "code";
}
export interface SignupOut {
  user_id: string;
  totp_secret: string;
  otpauth_uri: string;
  recovery_codes: string[];
  role: string;
}
export interface PendingOut {
  pending_token: string;
  expires_in: number;
  methods: ("totp" | "recovery_code")[];
}
export interface TokenOut {
  access_token: string;
  expires_in: number;
  recovery_codes_left: number | null;
  role: string;
  recovery_mode: "admin" | "code";
  must_change_password: boolean;
  kdf_salt: string | null;
  kdf_params: KdfParamsWire | null;
  wrapped_keys: Record<string, string>;
}
export interface PasswordChangeIn {
  current_auth_key: string;
  auth_key: string;
  kdf_salt: string;
  kdf_params: KdfParamsWire;
  dk_by_password: string;
}
export interface RecoveryVerifiedOut {
  mode: "admin" | "code";
  request_id: string | null;
  status_token: string | null;
  dk_by_code: string | null;
  reset_token: string | null;
}
export interface RecoveryResetIn {
  reset_token: string;
  auth_key: string;
  kdf_salt: string;
  kdf_params: KdfParamsWire;
  dk_by_password: string;
}

export interface AuthApi {
  prelogin(email: string): Promise<PreloginOut>;
  signup(body: SignupIn): Promise<SignupOut>;
  login(email: string, authKey: string): Promise<PendingOut>;
  secondFactor(pendingToken: string, code: string): Promise<TokenOut>;
  changePassword(token: string, body: PasswordChangeIn): Promise<void>;
  /** Replaces a wrapped key (PUT /keys/{kind}). */
  storeKey(token: string, kind: string, blob: string): Promise<void>;
  logout(): Promise<void>;
  /** Uses the refresh cookie. */
  refresh(): Promise<TokenOut>;
  recoveryRequest(email: string): Promise<void>;
  recoveryVerify(email: string, code: string): Promise<RecoveryVerifiedOut>;
  recoveryStatus(requestId: string, statusToken: string): Promise<string>;
  recoveryReset(body: RecoveryResetIn): Promise<void>;
}

type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string; credentials?: "include" },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** The server explains an error in `detail` (a sentence) or, for validation, a list. */
async function message(res: { status: number; json(): Promise<unknown> }): Promise<string> {
  try {
    const body = (await res.json()) as { detail?: unknown; title?: string };
    if (typeof body.detail === "string") return body.detail;
    if (typeof body.title === "string") return body.title;
  } catch {
    // no body
  }
  return `Request failed with ${res.status}`;
}

export function httpAuthApi(fetchFn: FetchLike, baseUrl: string): AuthApi {
  async function call<T>(method: string, path: string, body?: unknown, token?: string): Promise<T> {
    const headers: Record<string, string> = {};
    if (token) headers["Authorization"] = `Bearer ${token}`;
    const init: { method: string; headers: Record<string, string>; body?: string; credentials: "include" } = {
      method,
      headers,
      credentials: "include", // the refresh cookie
    };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }
    const res = await fetchFn(`${baseUrl}/api/v1${path}`, init);
    if (!res.ok) throw new AuthHttpError(res.status, await message(res));
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }
  return {
    prelogin: (email) => call("POST", "/auth/prelogin", { email }),
    signup: (body) => call("POST", "/auth/signup", body),
    login: (email, authKey) => call("POST", "/auth/login", { email, auth_key: authKey }),
    secondFactor: (pendingToken, code) => call("POST", "/auth/totp/verify", { pending_token: pendingToken, code }),
    changePassword: (token, body) => call("POST", "/keys/password", body, token),
    storeKey: (token, kind, blob) => call("PUT", `/keys/${kind}`, { blob }, token),
    logout: () => call("POST", "/auth/logout"),
    refresh: () => call("POST", "/auth/refresh"),
    recoveryRequest: (email) => call("POST", "/recovery/request", { email }),
    recoveryVerify: (email, code) => call("POST", "/recovery/verify", { email, code }),
    recoveryStatus: async (requestId, statusToken) =>
      (await call<{ status: string }>("GET", `/recovery/status?request_id=${encodeURIComponent(requestId)}&token=${encodeURIComponent(statusToken)}`)).status,
    recoveryReset: (body) => call("POST", "/recovery/reset", body),
  };
}
