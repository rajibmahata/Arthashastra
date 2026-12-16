import "../global.css";
import Manrope_600SemiBold from "@expo-google-fonts/manrope/600SemiBold/Manrope_600SemiBold.ttf";
import Manrope_700Bold from "@expo-google-fonts/manrope/700Bold/Manrope_700Bold.ttf";
import InstrumentSans_400Regular from "@expo-google-fonts/instrument-sans/400Regular/InstrumentSans_400Regular.ttf";
import InstrumentSans_500Medium from "@expo-google-fonts/instrument-sans/500Medium/InstrumentSans_500Medium.ttf";
import InstrumentSans_600SemiBold from "@expo-google-fonts/instrument-sans/600SemiBold/InstrumentSans_600SemiBold.ttf";
import FragmentMono_400Regular from "@expo-google-fonts/fragment-mono/400Regular/FragmentMono_400Regular.ttf";
import { useFonts } from "expo-font";
import { Redirect, Slot, useSegments } from "expo-router";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ThemeProvider } from "../design/theme";
import { AuthProvider, useAuth } from "../lib/auth-context";

const GALLERY = process.env["EXPO_PUBLIC_GALLERY"] === "1"; // demo components, off in real builds

/** Sends each person to the right place for their state: signed out, locked, forced password change, or in. */
function Gate() {
  const { status, session } = useAuth();
  const [first, second] = useSegments() as string[];
  const inAuth = first === "(auth)";
  if (status === "loading") return null;
  if (GALLERY && first === "gallery") return <Slot />;
  if (status === "signed-out") {
    const open = inAuth && second !== "unlock";
    return open ? <Slot /> : <Redirect href="/sign-in" />;
  }
  if (status === "locked") return inAuth && (second === "unlock" || second === "reset-password") ? <Slot /> : <Redirect href="/unlock" />;
  if (session?.mustChangePassword) return first === "change-password" ? <Slot /> : <Redirect href="/change-password" />;
  return inAuth ? <Redirect href="/" /> : <Slot />;
}

export default function RootLayout() {
  // Fonts are bundled with the app: no request to Google at run time.
  const [ready] = useFonts({ Manrope_600SemiBold, Manrope_700Bold, InstrumentSans_400Regular, InstrumentSans_500Medium, InstrumentSans_600SemiBold, FragmentMono_400Regular });
  if (!ready) return null;
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <AuthProvider>
          <Gate />
        </AuthProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
