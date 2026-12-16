import { useRouter } from "expo-router";
import { View } from "react-native";
import { Card, PrimaryButton, Screen, SecondaryButton, Text } from "../components";
import { useAuth } from "../lib/auth-context";

/** Placeholder home. The real tabs arrive in M9c. */
export default function Home() {
  const auth = useAuth();
  const router = useRouter();
  return (
    <Screen title="You are signed in" subtitle="Your tabs arrive in the next milestone.">
      <Card tone="low">
        <Text variant="body-md" className="text-on-surface-variant">
          Signed in as {auth.vault?.email ?? "you"}. Your data key is open on this device.
        </Text>
      </Card>
      <View className="gap-3">
        <SecondaryButton label="Change password" onPress={() => router.push("/change-password")} />
        <SecondaryButton label="Lock now" onPress={() => auth.lock()} />
        <PrimaryButton label="Sign out" onPress={() => void auth.signOut()} />
      </View>
    </Screen>
  );
}
