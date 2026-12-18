/** The SHA-256 in a `.sha256` file ("<64 hex>  file name"), or null. Anything else, such as the web page a server sends for an unknown path, is not a fingerprint. */
export function parseFingerprint(text: string | null): string | null {
  const first = text?.trim().split(/\s+/)[0] ?? "";
  return /^[0-9a-f]{64}$/i.test(first) ? first.toLowerCase() : null;
}
