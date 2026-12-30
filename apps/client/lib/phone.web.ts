import { AUTHENTICATOR_APPLE_URL, AUTHENTICATOR_PLAY_URL } from "./links";

export async function copySensitive(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** A browser does not say whether an app took the link, so the page always shows the way by hand too. */
export async function linkAuthenticator(uri: string): Promise<boolean> {
  window.location.assign(uri);
  return true;
}

/** A web page is not told which apps there are. */
export const hasAuthenticator = (): boolean | null => null;

/** A web page cannot open another app without handing it something. */
export const canOpenAuthenticator = false;
export const openAuthenticator = (): boolean => false;

const isApple = (): boolean => /iPhone|iPad|iPod/.test(navigator.userAgent);
export const authenticatorStore = (): string => (isApple() ? AUTHENTICATOR_APPLE_URL : AUTHENTICATOR_PLAY_URL);
