import type { SignupOut } from "@arthashastra/core/src/auth/api";

export interface Unfinished {
  email: string;
  setup: SignupOut;
  savedAt: number;
}

/** After this the key is forgotten. Long enough to come back another day. */
export const KEEP_MS = 7 * 86_400_000;

/** What was kept, or null when it is damaged or too old. */
export function parseUnfinished(raw: string | null, now: number): Unfinished | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<Unfinished>;
    const s = v.setup;
    if (typeof v.email !== "string" || typeof v.savedAt !== "number" || typeof s?.totp_secret !== "string" || typeof s.otpauth_uri !== "string" || !Array.isArray(s.recovery_codes)) return null;
    return now - v.savedAt > KEEP_MS ? null : (v as Unfinished);
  } catch {
    return null;
  }
}

/** "JBSW Y3DP": easier to compare by eye. The authenticator app ignores the spaces. */
export const inFours = (secret: string): string => secret.replace(/\s+/g, "").replace(/(.{4})(?=.)/g, "$1 ");
