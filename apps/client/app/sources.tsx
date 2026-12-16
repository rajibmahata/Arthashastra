import { useRouter } from "expo-router";
import { View } from "react-native";
import { Card, PrimaryButton, Screen, SecondaryButton, Text } from "../components";
import { useAuth } from "../lib/auth-context";
import { useDevice } from "../lib/device";

const SYNC_WORDS = { syncing: "Syncing now", synced: "Up to date with your other devices", offline: "Not synced. This device has the latest it could get", local: "Demo data on this device only" } as const;

/** Sources and security. The upload flows, devices list and security settings arrive in M9d; until then the account actions live here. */
export default function Sources() {
  const auth = useAuth();
  const device = useDevice();
  const router = useRouter();
  return (
    <Screen title="Sources and security" subtitle="Where your data comes from and how it is kept safe.">
      <Card tone="low">
        <Text variant="title-md">Sync</Text>
        <Text variant="body-md" className="text-on-surface-variant">
          {SYNC_WORDS[device.sync]}
        </Text>
      </Card>
      <Card tone="low">
        <Text variant="body-md" className="text-on-surface-variant">
          Signed in as {auth.vault?.email ?? "you"}. Your data key is open on this device only while it is unlocked.
        </Text>
      </Card>
      <View className="gap-3">
        <SecondaryButton label="Sync now" onPress={() => void device.syncNow()} />
        <SecondaryButton label="Change password" onPress={() => router.push("/change-password")} />
        <SecondaryButton label="Lock now" onPress={() => auth.lock()} />
        <PrimaryButton label="Sign out" onPress={() => void auth.signOut()} />
        <SecondaryButton label="Back" onPress={() => router.back()} />
      </View>
    </Screen>
  );
}
