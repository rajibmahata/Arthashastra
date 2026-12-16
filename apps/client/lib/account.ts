import { useCallback, useMemo, useState } from "react";
import { AccountHttpError, accountApi, type AccountApi } from "@arthashastra/core/src/account/index";
import { BadBackup } from "@arthashastra/core/src/account/backup";
import { WrongPassword } from "@arthashastra/core/src/auth/service";
import { useAuth } from "./auth-context";
import { API_URL } from "./config";

/** The server account calls, signed with the current access token. */
export function useAccountApi(): AccountApi {
  const { session } = useAuth();
  const token = session?.accessToken ?? "";
  return useMemo(() => accountApi(fetch as never, API_URL, () => token), [token]);
}

/** Plain words for what can go wrong on these screens. */
export function describe(e: unknown): string {
  if (e instanceof WrongPassword) return "That password does not open your data";
  if (e instanceof BadBackup) return e.message;
  if (e instanceof AccountHttpError) {
    if (e.status === 401) return "Your sign in has expired. Lock the app, unlock it again and retry";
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

/** Saves bytes or text as a file in the browser. */
export function download(name: string, data: string | Uint8Array, mime: string): void {
  const blob = new Blob([data as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** Lets the person pick one file; resolves with its bytes, or null when they cancel. */
export function pickFile(accept: string): Promise<Uint8Array | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.onchange = async () => {
      const f = input.files?.[0];
      resolve(f ? new Uint8Array(await f.arrayBuffer()) : null);
    };
    input.oncancel = () => resolve(null);
    input.click();
  });
}

/** Like pickFile, but also gives the file name, which the server uses to tell a PDF from a spreadsheet. */
export function pickNamedFile(accept: string): Promise<{ bytes: Uint8Array; name: string } | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.onchange = async () => {
      const f = input.files?.[0];
      resolve(f ? { bytes: new Uint8Array(await f.arrayBuffer()), name: f.name } : null);
    };
    input.oncancel = () => resolve(null);
    input.click();
  });
}
