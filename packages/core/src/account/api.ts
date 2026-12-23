// /me, /sessions, /devices and /admin over HTTP (docs/04). Field names follow
// services/arthashastra/api/schemas/auth.py. Nothing here carries financial data: none exists on the server.
export class AccountHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface Me {
  role: string;
  recovery_mode: string;
  must_change_password: boolean;
  id: string;
  email: string;
  created_at: string;
  passkeys: number;
  recovery_codes_left: number;
}
export interface SessionInfo {
  id: string;
  auth_method: string;
  created_at: string;
  last_used_at: string;
  expires_at: string;
  current: boolean;
}
export interface DeviceInfo {
  id: string;
  name: string;
  platform: string;
  created_at: string;
  last_seen_at: string | null;
}
export interface AdminRequest {
  id: string;
  user: string;
  status: string;
  created_at: string;
  expires_at: string;
}
export interface AdminUser {
  id: string;
  email: string;
  role: string;
  status: string;
  recovery_mode: string;
  devices: number;
  created_at: string;
}
/** What `arthashastra-recover` prints. */
export interface RecoveryResult {
  kdf_salt: string;
  kdf_params: { opslimit: number; memlimit: number };
  auth_key: string;
  dk_by_password: string;
}

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export function accountApi(fetchFn: FetchLike, baseUrl: string, getToken: () => string | Promise<string>) {
  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { Authorization: `Bearer ${await getToken()}` };
    const init: { method: string; headers: Record<string, string>; body?: string } = { method, headers };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }
    const res = await fetchFn(`${baseUrl}/api/v1${path}`, init);
    if (!res.ok) throw new AccountHttpError(res.status, `${method} ${path} failed with ${res.status}`);
    return (res.status === 204 ? null : await res.json()) as T;
  }
  return {
    me: () => call<Me>("GET", "/me"),
    sessions: () => call<SessionInfo[]>("GET", "/sessions"),
    revokeSession: (id: string) => call<null>("DELETE", `/sessions/${id}`),
    devices: () => call<DeviceInfo[]>("GET", "/devices"),
    revokeDevice: (id: string) => call<null>("DELETE", `/devices/${id}`),
    /** Needs the auth key, so a stolen access token alone cannot erase the account (AC16.2). */
    deleteMe: (authKey: string) => call<null>("DELETE", "/me", { auth_key: authKey }),
    admin: {
      requests: () => call<AdminRequest[]>("GET", "/admin/recovery"),
      users: () => call<AdminUser[]>("GET", "/admin/users"),
      approve: (id: string) => call<null>("POST", `/admin/recovery/${id}/approve`),
      reject: (id: string) => call<null>("POST", `/admin/recovery/${id}/reject`),
      blob: (id: string) => call<{ dk_by_admin: string }>("GET", `/admin/recovery/${id}/blob`),
      complete: (id: string, result: RecoveryResult) => call<null>("POST", `/admin/recovery/${id}/complete`, result),
    },
  };
}
export type AccountApi = ReturnType<typeof accountApi>;

/** Reads the JSON the offline tool printed. Anything else is refused before it is sent. */
export function parseRecoveryResult(text: string): RecoveryResult {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new Error("That is not the output of the recovery tool");
  }
  const o = v as Partial<RecoveryResult>;
  const ok =
    typeof o?.kdf_salt === "string" &&
    typeof o.auth_key === "string" &&
    typeof o.dk_by_password === "string" &&
    typeof o.kdf_params?.opslimit === "number" &&
    typeof o.kdf_params.memlimit === "number";
  if (!ok) throw new Error("That is not the output of the recovery tool");
  return { kdf_salt: o.kdf_salt!, kdf_params: o.kdf_params!, auth_key: o.auth_key!, dk_by_password: o.dk_by_password! };
}
