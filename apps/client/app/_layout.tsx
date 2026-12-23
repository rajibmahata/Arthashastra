import "../global.css";
import Manrope_600SemiBold from "@expo-google-fonts/manrope/600SemiBold/Manrope_600SemiBold.ttf";
import Manrope_700Bold from "@expo-google-fonts/manrope/700Bold/Manrope_700Bold.ttf";
import InstrumentSans_400Regular from "@expo-google-fonts/instrument-sans/400Regular/InstrumentSans_400Regular.ttf";
import InstrumentSans_500Medium from "@expo-google-fonts/instrument-sans/500Medium/InstrumentSans_500Medium.ttf";
import InstrumentSans_600SemiBold from "@expo-google-fonts/instrument-sans/600SemiBold/InstrumentSans_600SemiBold.ttf";
import FragmentMono_400Regular from "@expo-google-fonts/fragment-mono/400Regular/FragmentMono_400Regular.ttf";
import { useFonts } from "expo-font";
import { Slot, useRootNavigationState, useRouter, useSegments } from "expo-router";
import { useEffect } from "react";
import { Platform } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ThemeProvider } from "../design/theme";
import { AuthProvider, useAuth } from "../lib/auth-context";
import "../lib/background"; // registers the background task before anything renders
import { AutoLock } from "../lib/auto-lock";
import { ScreenGuard } from "../components/ScreenGuard";
import { DeviceProvider } from "../lib/device";
import { ThemeChoiceProvider } from "../lib/theme-choice";

const GALLERY = process.env["EXPO_PUBLIC_GALLERY"] === "1"; // demo components, off in real builds

/** Where a person belongs for their state, or null when the current screen is right. */
function placeFor(status: string, mustChange: boolean, first: string | undefined, second: string | undefined): string | null {
  const inAuth = first === "(auth)";
  if (GALLERY && first === "gallery") return null;
  if (status === "signed-out") {
    if (inAuth && second !== "unlock") return null;
    // The web address itself opens the public front page; every other screen asks for sign in.
    return Platform.OS === "web" && first === "(tabs)" && second === undefined ? "/welcome" : "/sign-in";
  }
  if (status === "locked") return inAuth && (second === "unlock" || second === "reset-password") ? null : "/unlock";
  if (mustChange) return first === "change-password" ? null : "/change-password";
  return inAuth ? "/(tabs)" : null;
}

/**
 * Sends each person to the right place for their state: signed out, locked, forced password
 * change, or in. The navigator stays mounted while it redirects: swapping it for a Redirect
 * element made it restart from its last screen.
 */
function Gate() {
  const { status, session } = useAuth();
  const [first, second] = useSegments() as string[];
  const router = useRouter();
  const ready = !!useRootNavigationState()?.key;
  const target = status === "loading" ? null : placeFor(status, !!session?.mustChangePassword, first, second);
  useEffect(() => {
    if (ready && target) router.replace(target as never);
  }, [ready, target, router]);
  if (status === "loading") return null;
  return (
    <ScreenGuard place={[first, second].join("/")}>
      <Slot />
    </ScreenGuard>
  );
}

export default function RootLayout() {
  // Fonts are bundled with the app: no request to Google at run time.
  const [ready] = useFonts({ Manrope_600SemiBold, Manrope_700Bold, InstrumentSans_400Regular, InstrumentSans_500Medium, InstrumentSans_600SemiBold, FragmentMono_400Regular });
  if (!ready) return null;
  return (
    <SafeAreaProvider>
      <ThemeChoiceProvider>
        {(choice) => (
      <ThemeProvider choice={choice}>
        <AuthProvider>
          {/* Always mounted, so the navigator never remounts; it holds a database only while a session is open. */}
          <DeviceProvider>
            <Gate />
            <AutoLock />
          </DeviceProvider>
        </AuthProvider>
      </ThemeProvider>
        )}
      </ThemeChoiceProvider>
    </SafeAreaProvider>
  );
}
