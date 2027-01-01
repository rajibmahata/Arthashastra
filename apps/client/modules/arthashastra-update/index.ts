import { requireNativeModule } from "expo-modules-core";

export interface Installed {
  versionCode: number;
  versionName: string;
  /** False on the first version this phone ever had. */
  updated: boolean;
}

export interface Available {
  versionCode: number;
  /** Null when our site has no note for this version. */
  version: string | null;
  note: string | null;
  from: "play" | "site";
}

interface Native {
  /** Keeps a check twice a day, also while the app is closed or locked. Safe to call at every start. */
  start(siteUrl: string): void;
  installed(): Installed;
  /** The newer version this phone can install now, or null. */
  available(siteUrl: string): Promise<Available | null>;
}

export default requireNativeModule<Native>("ArthashastraUpdate");
