import { useCallback, useMemo, useState } from "react";
import { AccountHttpError, accountApi, type AccountApi } from "@arthashastra/core/src/account/index";
import { BadBackup } from "@arthashastra/core/src/account/backup";
import { WrongPassword } from "@arthashastra/core/src/auth/service";
import { useAuth } from "./auth-context";
import { API_URL } from "./config";
import { freshToken } from "./fresh-token";

/** The server account calls, signed with the current access token. */
export function useAccountApi(): AccountApi {
  const { session } = useAuth();
  return useMemo(() => accountApi(fetch as never, API_URL, () => freshToken(session)), [session]);
}

/** Plain words for what can go wrong on these screens. */
export function describe(e: unknown): string {
  if (e instanceof WrongPassword) return "That password does not open your data";
  if (e instanceof BadBackup) return e.message;
  if (e instanceof AccountHttpError) {
    if (e.status === 401) return "Your sign in has ended. Go to Security, sign out, then sign in again";
    if (e.status === 403) return "This needs a fresh sign in. Sign out, sign in again and retry";
    if (e.status === 404) return "That no longer exists";
    if (e.status === 409) return "That cannot be done in the current state";
    if (e.status === 429) return "Too many tries. Wait a minute and try again";
  }
  if (e instanceof Error && e.message && !/fetch|network|failed with/i.test(e.message)) return e.message;
  return "Something went wrong. Check your connection and try again";
}

/** Runs an action with a busy flag and a plain-words error. Returns true when it worked. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (action: () => Promise<void>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await action();
      return true;
    } catch (e) {
      setError(describe(e));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, setError, run };
}

export { canShareFiles, download, pickFile, pickNamedFile, savesFiles, shareFile } from "./files";
