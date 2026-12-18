import { useEffect, useState } from "react";
import { API_URL } from "./config";
import { parseFingerprint } from "./fingerprint";

/** Where the Android app is served: the same site, from infra/web-dist/downloads. Signed by us, not by Google Play. */
export const APK_URL = `${API_URL}/downloads/arthashastra.apk`;

export type ApkStatus = "checking" | "ready" | "missing";

/** Whether the APK is published: its `.sha256` must be there and be a real fingerprint. Without that the download is hidden, so nobody downloads a web page named .apk. */
export function useApk(): { sha: string | null; status: ApkStatus } {
  const [state, setState] = useState<{ sha: string | null; status: ApkStatus }>({ sha: null, status: "checking" });
  useEffect(() => {
    fetch(`${APK_URL}.sha256`)
      .then((r) => (r.ok ? r.text() : null))
      .then((t) => {
        const sha = parseFingerprint(t);
        setState({ sha, status: sha ? "ready" : "missing" });
      })
      .catch(() => setState({ sha: null, status: "missing" }));
  }, []);
  return state;
}
