import { useRouter } from "expo-router";
import { Linking, View } from "react-native";
import { Card, Icon, InfoBanner, PrimaryButton, QrCode, Screen, Text } from "../../components";
import { APK_URL, useApk } from "../../lib/apk";

const STEPS = [
  "Download the file on your phone.",
  "When Android asks, allow installs from this source. It is asked once.",
  "Open Arthashastra and sign in.",
];

const PROMISES = [
  "Your money data stays on your own devices. This server never sees your amounts, merchants or balances.",
  "What is stored here is locked with your password on your device, so nobody here can read it.",
  "Your password never leaves your device. If you forget it, only the recovery option you chose at signup can restore your data.",
  "Bank messages are read on your phone only to find money messages. One time codes and personal messages are dropped, never stored or sent.",
  "Statements you upload are read and forgotten. PDF passwords are never saved.",
  "No ads and no tracking. It helps you budget and plan cash flow. It never tells you what to invest in.",
];

/** The public front page of the web app: what it is, how to get the Android app, and how data is protected. */
export default function Welcome() {
  const { sha, status } = useApk();
  const router = useRouter();
  return (
    <Screen
      brand
      title="Know where every rupee goes"
      subtitle="Arthashastra reads your bank messages, statements and investment reports on your own devices, sorts every rupee, and reminds you before bills are due."
    >
      <PrimaryButton label="Sign in" onPress={() => router.push("/sign-in")} />
      <InfoBanner tone="info" text="Early access. Accounts are by invitation for now. Ask the owner if you need one" />

      <Text variant="title-lg" accessibilityRole="header">
        Get the Android app
      </Text>
      <Text variant="body-md" className="text-on-surface-variant">
        The Android app reads bank messages and shows reminders. It needs Android 8 or newer.
      </Text>
      {status === "missing" ? (
        <InfoBanner tone="warning" text="The Android app is not published on this site yet. Ask the owner for the file" />
      ) : (
        <PrimaryButton label="Download for Android" icon="download" disabled={status === "checking"} onPress={() => void Linking.openURL(APK_URL)} />
      )}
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
      {status === "ready" ? (
      <Card tone="low">
        <View className="items-center gap-2">
          <QrCode text={APK_URL} size={160} label="QR code that opens the Android app download" />
          <Text variant="body-sm" className="text-on-surface-variant">
            On a laptop? Scan this with your phone
          </Text>
        </View>
      </Card>
      ) : null}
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
        Why it is not on Google Play
      </Text>
      <Card>
        <Text variant="body-md">
          Arthashastra is a lab product from RajibLabs. There is no budget for a Google Play listing yet, so the app is shared directly from this site and signed by us. Android shows a warning for apps from outside Google Play, and that is expected here. We plan to publish on Google Play as the product grows. Until then, compare the fingerprint above with your download before you install.
        </Text>
      </Card>

      <Text variant="title-lg" accessibilityRole="header">
        Your data in short
      </Text>
      <Card>
        {PROMISES.map((p) => (
          <View key={p} className="flex-row gap-3 py-2">
            <Icon name="lock" size={16} />
            <Text variant="body-md" className="flex-1">
              {p}
            </Text>
          </View>
        ))}
      </Card>
    </Screen>
  );
}
