export interface Where {
  status: string;
  mustChange: boolean;
  first: string | undefined;
  second: string | undefined;
  /** Someone was signed in or locked since the app started. */
  wasIn: boolean;
  web: boolean;
  gallery: boolean;
  /** An account was made and its authenticator is not linked yet. */
  setupWaiting: boolean;
  introSeen: boolean;
}

/** Where a person belongs for their state, or null when the current screen is right. */
export function placeFor(w: Where): string | null {
  const inAuth = w.first === "(auth)";
  if (w.gallery && w.first === "gallery") return null;
  if (w.status === "signed-out") {
    if (inAuth && w.second !== "unlock") return null;
    if (w.wasIn) return "/sign-in"; // someone who just signed out gets the sign in page, not an introduction
    if (w.setupWaiting) return "/setup-2fa";
    // The web address itself opens the public front page; every other screen asks for sign in.
    if (w.web) return w.first === "(tabs)" && w.second === undefined ? "/welcome" : "/sign-in";
    return w.introSeen ? "/sign-in" : "/intro";
  }
  if (w.status === "locked") return inAuth && (w.second === "unlock" || w.second === "two-factor" || w.second === "reset-password") ? null : "/unlock";
  if (w.mustChange) return w.first === "change-password" ? null : "/change-password";
  return inAuth ? "/(tabs)" : null;
}
