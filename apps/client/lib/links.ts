/** The maker of the app, linked from the front page. */
export const RAJIBLABS_URL = "https://rajiblabs.com/";

/** Public pages on our own server, also given to Google Play (static files in apps/client/public). */
export const PRIVACY_PATH = "/privacy.html";
export const DELETE_ACCOUNT_PATH = "/delete-account.html";
export const TERMS_PATH = "/terms.html";
export const SUPPORT_PATH = "/support.html";
export const ABOUT_PATH = "/about.html";

/** Google Authenticator, for the setup steps. */
export const AUTHENTICATOR_PLAY_URL = "https://play.google.com/store/apps/details?id=com.google.android.apps.authenticator2";
export const AUTHENTICATOR_APPLE_URL = "https://apps.apple.com/app/google-authenticator/id388497605";

/** The public pages in the order footers list them. The names are what people see. */
export const PUBLIC_PAGES: [string, string][] = [
  ["About", ABOUT_PATH],
  ["Privacy", PRIVACY_PATH],
  ["Terms", TERMS_PATH],
  ["Help and contact", SUPPORT_PATH],
  ["Delete account", DELETE_ACCOUNT_PATH],
];
