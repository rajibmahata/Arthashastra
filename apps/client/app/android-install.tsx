import { Linking, View } from "react-native";
import { Card, InfoBanner, PrimaryButton, SecondaryButton, SubScreen, Text } from "../components";
import { APK_URL as APK, useApk } from "../lib/apk";
import { API_URL } from "../lib/config";
import { GUIDE_PATH, PLAY_STORE_URL, PLAY_TEST_URL } from "../lib/links";

const STEPS = [
  "Open this page on your phone and tap Download the app.",
  "When Android asks, allow installs from this source (it is asked once, in Settings).",
  "Open Arthashastra and sign in with the same email and password. Your data syncs encrypted.",
  "Tap Allow when it asks to read bank messages. You can change this any time in Android settings.",
];
const PERMISSIONS = [
  ["Read SMS", "Only to find messages from bank senders. Messages from anyone else are skipped before the app sees them, and one time codes are dropped on the phone. Neither is ever stored or sent."],
  ["Notifications", "Reminders for bills, EMIs and low balance. They are made on the phone, not by a server."],
  ["Fingerprint", "Optional. Opens the app without typing the password. Your fingerprint never leaves the phone."],
];
const BLOCKED = [
  "On the computer, install Android platform tools (adb) from developer.android.com.",
  "On the phone, open Settings, About phone, tap Build number seven times, then turn on USB debugging in Developer options.",
  "Connect the phone with a cable and accept the prompt on the phone.",
  "Run adb install arthashastra.apk on the computer. This check covers installs from a browser, chat app or file manager, not this route.",
];

/** S12: how to install the Android app. The file is served from the same site (infra/web/downloads) and is signed by us, not by Google Play. The Google Play copy is a closed test. */
export default function AndroidInstall() {
  const { sha, status } = useApk();
  return (
    <SubScreen title="Install the Android app">
      <Text variant="body-md" className="text-on-surface-variant">
        The Android app reads your bank messages and shows reminders. Get it from Google Play if you were invited to the test, or download the file from this site.
      </Text>
      <Card>
        <View className="gap-3">
          <Text variant="title-lg" accessibilityRole="header">
            From Google Play
          </Text>
          <Text variant="body-md" className="text-on-surface-variant">
            Both links work only with the invited Google account. Join the test once, then install.
          </Text>
          <SecondaryButton label="1. Join the test" icon="open_in_new" onPress={() => void Linking.openURL(PLAY_TEST_URL)} />
          <PrimaryButton label="2. Install from Google Play" icon="shop" onPress={() => void Linking.openURL(PLAY_STORE_URL)} />
          <SecondaryButton label="Read the guide (PDF)" icon="menu_book" onPress={() => void Linking.openURL(`${API_URL}${GUIDE_PATH}`)} />
        </View>
      </Card>
      <Text variant="title-lg" accessibilityRole="header">
        From this site
      </Text>
      {status === "missing" ? (
        <InfoBanner tone="warning" text="The Android app is not published on this site yet. Ask the owner for the file" />
      ) : (
        <PrimaryButton label="Download the app" disabled={status === "checking"} onPress={() => void Linking.openURL(APK)} />
      )}
      {sha ? (
        <Card tone="low">
          <Text variant="label-md" className="text-on-surface-variant">
            File fingerprint (SHA-256). It should match what you downloaded
          </Text>
          <Text variant="mono-sm" selectable>
            {sha}
          </Text>
        </Card>
      ) : null}
      <Text variant="title-lg" accessibilityRole="header">
        Steps
      </Text>
      <Card>
        {STEPS.map((s, i) => (
          <View key={s} className="flex-row gap-3 py-2">
            <Text variant="title-md" className="text-primary">
              {i + 1}
            </Text>
            <Text variant="body-md" className="flex-1">
              {s}
            </Text>
          </View>
        ))}
      </Card>
      <Text variant="title-lg" accessibilityRole="header">
        If Play Protect blocks the install
      </Text>
      <InfoBanner
        tone="warning"
        text="On many phones in India, Google Play Protect stops this install with App blocked to protect your device. It does this to every app that reads SMS and is installed from a browser, chat app or file manager, whatever the app does. There is no Install anyway button. Install it from a computer instead"
      />
      <Card>
        {BLOCKED.map((s, i) => (
          <View key={s} className="flex-row gap-3 py-2">
            <Text variant="title-md" className="text-primary">
              {i + 1}
            </Text>
            <Text variant="body-md" className="flex-1">
              {s}
            </Text>
          </View>
        ))}
      </Card>
      <Text variant="title-lg" accessibilityRole="header">
        What the app asks for
      </Text>
      <Card>
        {PERMISSIONS.map(([name, why]) => (
          <View key={name} className="py-2">
            <Text variant="title-md">{name}</Text>
            <Text variant="body-sm" className="text-on-surface-variant">
              {why}
            </Text>
          </View>
        ))}
      </Card>
      <InfoBanner tone="info" text="Sign up is not open to everyone yet. Ask the owner if you need an account" />
    </SubScreen>
  );
}
