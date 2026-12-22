import { useEffect, useState } from "react";
import { API_URL } from "./config";
import { formatPublished, formatSize, parseVersion } from "./apkInfo";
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

export interface ApkDetails {
  version: string | null;
  published: string | null;
  size: string | null;
}

/** What the server says about the published file. Each value is left out when it cannot be read; nothing is guessed. */
export function useApkDetails(status: ApkStatus): ApkDetails {
  const [details, setDetails] = useState<ApkDetails>({ version: null, published: null, size: null });
  useEffect(() => {
    if (status !== "ready") return;
    const file = fetch(APK_URL, { method: "HEAD" })
      .then((r) => (r.ok ? r.headers : null))
      .catch(() => null);
    const version = fetch(`${APK_URL}.version`)
      .then((r) => (r.ok ? r.text() : null))
      .catch(() => null);
    void Promise.all([file, version]).then(([h, v]) =>
      setDetails({ version: parseVersion(v), published: formatPublished(h?.get("last-modified") ?? null), size: formatSize(h?.get("content-length") ?? null) }),
    );
  }, [status]);
  return details;
}
