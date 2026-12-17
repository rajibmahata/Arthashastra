import { useEffect, useState } from "react";
import { API_URL } from "./config";

/** Where the Android app is served: the same site, from infra/web-dist/downloads. Signed by us, not by Google Play. */
export const APK_URL = `${API_URL}/downloads/arthashastra.apk`;

/** SHA-256 of the published file (the .sha256 next to it), or null when it is not there. */
export function useApkFingerprint(): string | null {
  const [sha, setSha] = useState<string | null>(null);
  useEffect(() => {
    fetch(`${APK_URL}.sha256`)
      .then((r) => (r.ok ? r.text() : null))
      .then((t) => setSha(t ? (t.trim().split(/\s+/)[0] ?? null) : null))
      .catch(() => setSha(null));
  }, []);
  return sha;
}
