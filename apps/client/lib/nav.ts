/**
 * Where a detail screen goes back to. A screen that opens a detail passes its own address as
 * `from`, so back (the arrow or the phone back button) returns there and not to Home.
 * Only an address inside the app is accepted; anything else falls back to the default.
 */
export function backTarget(from: unknown, fallback: string): string {
  if (typeof from !== "string" || from.length === 0 || from.length > 200) return fallback;
  if (!from.startsWith("/") || from.startsWith("//") || from.includes("\\") || from.includes(":")) return fallback;
  return from;
}

/** The Activity address for a filter and a month, so going back keeps what was chosen. */
export function activityHref(filter: string, month?: string): string {
  const q = [...(filter === "all" ? [] : [`filter=${encodeURIComponent(filter)}`]), ...(month ? [`month=${encodeURIComponent(month)}`] : [])];
  return q.length ? `/activity?${q.join("&")}` : "/activity";
}
