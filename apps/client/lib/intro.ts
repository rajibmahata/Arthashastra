import { kv } from "./kv";

export { INTRO } from "./intro-text";

const KEY = "arthashastra.intro.seen";
export const introSeen = async (): Promise<boolean> => (await kv.get(KEY).catch(() => "1")) === "1";
export const markIntroSeen = (): Promise<void> => kv.set(KEY, "1").catch(() => undefined);
