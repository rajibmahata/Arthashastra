const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "74 MB" from a Content-Length header (decimal MB, as phones show it), or null. */
export function formatSize(length: string | null): string | null {
  const bytes = Number(length);
  return Number.isFinite(bytes) && bytes >= 1_000_000 ? `${Math.round(bytes / 1_000_000)} MB` : null;
}

/** "19 Dec 2026" from a Last-Modified header, or null. */
export function formatPublished(header: string | null): string | null {
  const at = header ? new Date(header) : null;
  return at && !Number.isNaN(at.getTime()) ? `${at.getDate()} ${MONTHS[at.getMonth()]} ${at.getFullYear()}` : null;
}

/** The text of the `.version` file next to the APK, e.g. "0.1.0 (build 1)", or null for anything else. */
export function parseVersion(text: string | null): string | null {
  const v = text?.trim() ?? "";
  return /^\d+\.\d+(\.\d+)?( \(build \d+\))?$/.test(v) ? v : null;
}
