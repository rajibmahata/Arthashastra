import "../global.css";
import Manrope_600SemiBold from "@expo-google-fonts/manrope/600SemiBold/Manrope_600SemiBold.ttf";
import Manrope_700Bold from "@expo-google-fonts/manrope/700Bold/Manrope_700Bold.ttf";
import InstrumentSans_400Regular from "@expo-google-fonts/instrument-sans/400Regular/InstrumentSans_400Regular.ttf";
import InstrumentSans_500Medium from "@expo-google-fonts/instrument-sans/500Medium/InstrumentSans_500Medium.ttf";
import InstrumentSans_600SemiBold from "@expo-google-fonts/instrument-sans/600SemiBold/InstrumentSans_600SemiBold.ttf";
import FragmentMono_400Regular from "@expo-google-fonts/fragment-mono/400Regular/FragmentMono_400Regular.ttf";
import { useFonts } from "expo-font";
import { Slot, useRootNavigationState, useRouter, useSegments } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Platform } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ThemeProvider } from "../design/theme";
import { AuthProvider, useAuth } from "../lib/auth-context";
import "../lib/background"; // registers the background task before anything renders
import { startUpdateCheck } from "../lib/app-update";
import { AutoLock } from "../lib/auto-lock";
import * as SplashScreen from "expo-splash-screen";
import { LoadingScreen } from "../components/Loader";
import { ScreenGuard } from "../components/ScreenGuard";
import { DeviceProvider } from "../lib/device";
import { clearShared } from "../lib/files";
import { introSeen, markIntroSeen } from "../lib/intro";
import { placeFor } from "../lib/place";
import { ThemeChoiceProvider } from "../lib/theme-choice";

startUpdateCheck();
try {
  clearShared(); // a report shared before the app was closed
} catch {
  // the next share clears it
}
void SplashScreen.preventAutoHideAsync().catch(() => undefined); // the brand stays up until the first screen can be drawn

const GALLERY = process.env["EXPO_PUBLIC_GALLERY"] === "1"; // demo components, off in real builds

/**
 * Sends each person to the right place for their state: signed out, locked, forced password
 * change, or in. The navigator stays mounted while it redirects: swapping it for a Redirect
 * element made it restart from its last screen.
 */
function Gate() {
  const { status, session, signedUp } = useAuth();
  // The phone app introduces itself the first time it is opened. The web has its front page for that.
  const [seen, setSeen] = useState<boolean | null>(Platform.OS === "web" ? true : null);
  useEffect(() => {
    if (Platform.OS !== "web") void introSeen().then(setSeen);
  }, []);
  const loading = status === "loading" || seen === null;
  const [first, second] = useSegments() as string[];
  const router = useRouter();
  const ready = !!useRootNavigationState()?.key;
  // Someone who just signed out gets the sign in page, not the public front page.
  const wasIn = useRef(false);
  if (status === "signed-in" || status === "locked") wasIn.current = true;
  const target = loading
    ? null
    : placeFor({ status, mustChange: !!session?.mustChangePassword, first, second, wasIn: wasIn.current, web: Platform.OS === "web", gallery: GALLERY, setupWaiting: !!signedUp, introSeen: seen });
  useEffect(() => {
    if (Platform.OS !== "web" && status === "signed-in") void markIntroSeen(); // someone who uses the app needs no introduction
  }, [status]);
  useEffect(() => {
    if (ready && target) router.replace(target as never);
  }, [ready, target, router]);
  useEffect(() => {
    if (!loading) void SplashScreen.hideAsync().catch(() => undefined);
  }, [loading]);
  if (loading) return <LoadingScreen />;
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
