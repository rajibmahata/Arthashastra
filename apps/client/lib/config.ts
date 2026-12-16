import { Platform } from "react-native";

/** API base URL. On the web build the API is on the same origin (Caddy), so the default is "". */
export const API_URL: string =
  process.env["EXPO_PUBLIC_API_URL"] ?? (Platform.OS === "web" && typeof window !== "undefined" ? window.location.origin : "");

/** The admin recovery PUBLIC key (hex). Public by design: it only locks, the private half stays offline. */
export const ADMIN_PUBLIC_KEY: string = process.env["EXPO_PUBLIC_ADMIN_PUBLIC_KEY"] ?? "";
