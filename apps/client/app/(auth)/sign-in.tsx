import { Link, useRouter } from "expo-router";
import { useState } from "react";
import { Platform, View } from "react-native";
import { FormError, Icon, PrimaryButton, InfoBanner, PrivacyNote, Screen, Text, TextField } from "../../components";
import { useAuth } from "../../lib/auth-context";
import { useSubmit } from "../../lib/use-submit";

export default function SignIn() {
  const auth = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const { busy, error, run } = useSubmit();
  const go = async () => {
    if (await run(() => auth.signIn(email, password))) router.push("/two-factor");
  };
  return (
    <Screen
      brand
      sideTitle="Your money, on your phone only."
      sideText="Sign in to see your monthly money flow, upcoming dues and insights."
      title="Welcome back"
      subtitle="Sign in to review your monthly money flow, upcoming dues and agent insights."
      footer={
        <View className="items-center gap-2">
          <View className="flex-row items-center gap-1">
            <Text variant="body-md" className="text-on-surface-variant">
              New to Arthashastra?
            </Text>
            <Link href="/create-account" accessibilityRole="link">
              <Text variant="label-lg" className="text-primary">
                Create account
              </Text>
            </Link>
          </View>
          {/* Web only: a store build must not lead to an APK download. */}
          {Platform.OS === "web" ? (
            <Link href="/welcome" accessibilityRole="link">
              <Text variant="label-md" className="text-primary">
                What is Arthashastra? Get the Android app
              </Text>
            </Link>
          ) : null}
          <View className="flex-row items-center gap-1">
            <Icon name="lock" size={14} />
            <Text variant="body-sm" className="text-on-surface-variant">
              Encrypted on this device. Your password never leaves it
            </Text>
          </View>
        </View>
      }
    >
      <View className="gap-4">
        {auth.signedUp ? <InfoBanner text={`${auth.signedUp.email} still needs its authenticator.`} actionLabel="Finish setup" onAction={() => router.push("/setup-2fa")} /> : null}
        <TextField label="Email" icon="mail" value={email} onChangeText={setEmail} placeholder="you@example.com" keyboardType="email-address" autoComplete="email" />
        <View className="gap-1">
          <View className="items-end">
            <Link href="/reset-password" accessibilityRole="link">
              <Text variant="label-md" className="text-primary">
                Forgot password
              </Text>
            </Link>
          </View>
          <TextField label="Password" icon="lock" value={password} onChangeText={setPassword} secure autoComplete="current-password" onSubmit={go} />
        </View>
        <FormError message={error} />
        <PrimaryButton large label="Sign in" busyLabel="Signing in" loading={busy} disabled={!email || !password} onPress={go} />
        <PrivacyNote icon="shield_lock" text="Next you will enter a code from your authenticator app." />
      </View>
    </Screen>
  );
}
