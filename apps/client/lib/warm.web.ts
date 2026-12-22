/** Metro adds this to require; the type is written here because the client does not pull in the bundler types. */
declare const require: { context(dir: string, deep: boolean, files: RegExp, mode: "lazy"): { (key: string): Promise<unknown>; keys(): string[] } };

/** Every screen, not loaded yet. The web build keeps each screen in a file of its own. */
const screens = require.context("../app", true, /^\.\/(?!_layout|gallery|\(auth\)).*\.tsx$/, "lazy");

/**
 * Loads the code of every screen a little after the app opens. Without this, a screen that was never visited cannot
 * open when the connection drops. No data is fetched, only code.
 */
export function warmScreens(): () => void {
  const t = setTimeout(() => {
    for (const key of screens.keys()) void screens(key).catch(() => undefined);
  }, 1500);
  return () => clearTimeout(t);
}
