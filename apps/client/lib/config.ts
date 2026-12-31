import { Platform } from "react-native";

/** API base URL. On the web build the API is on the same origin (Caddy), so the default is "". */
export const API_URL: string =
  process.env["EXPO_PUBLIC_API_URL"] ?? (Platform.OS === "web" && typeof window !== "undefined" ? window.location.origin : "");

/** The admin recovery PUBLIC key (hex). Public by design: it only locks, the private half stays offline. */
export const ADMIN_PUBLIC_KEY: string = process.env["EXPO_PUBLIC_ADMIN_PUBLIC_KEY"] ?? "";

/** Demo data for design QA and screenshots only: seeds an invented dataset and never talks to the server. */
export const DEMO: boolean = process.env["EXPO_PUBLIC_DEMO"] === "1";
/** The browser tests set another day in the demo build, to see the end of a month. */
const demoDay = DEMO && typeof localStorage !== "undefined" ? localStorage.getItem("demo.now") : null;
export const DEMO_NOW: number = Date.parse(demoDay ?? "2026-12-16T09:00:00+05:30");

/** The iPhone Shortcut set up screen. Off (owner request 2026-12-18): the server endpoint is off too. Set EXPO_PUBLIC_SHORTCUT=1 to show it again. */
export const SHORTCUT_ENABLED: boolean = process.env["EXPO_PUBLIC_SHORTCUT"] === "1";
