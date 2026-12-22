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

/** The Activity address for a filter, so going back keeps the chosen filter. */
export function activityHref(filter: string): string {
  return filter === "all" ? "/activity" : `/activity?filter=${encodeURIComponent(filter)}`;
}

/**
 * Back to the screen that opened this one, keeping its place (filter, scroll position). When there is no history
 * (the page was opened straight from a link) it goes to the fallback instead.
 */
export function goBack(router: { canGoBack(): boolean; back(): void; replace(href: never): void }, fallback: string): void {
  if (router.canGoBack()) router.back();
  else router.replace(fallback as never);
}
