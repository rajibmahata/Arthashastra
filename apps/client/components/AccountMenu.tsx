import { useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { reportMonthFor } from "@arthashastra/core/src/insights/index";
import { useAuth } from "../lib/auth-context";
import { useDevice } from "../lib/device";
import { SYNC_WORDS } from "../lib/sync-words";
import { useThemeChoice } from "../lib/theme-choice";
import { SecondaryButton } from "./Buttons";
import { Sheet } from "./Chrome";
import { FilterChips } from "./Inputs";
import { LegalLinks } from "./LegalLinks";
import { NavRow } from "./Rows";
import { SignOutPanel } from "./SignOut";
import { Text } from "./Text";

export const initialsOf = (email: string | undefined): string => (email ?? "you").split("@")[0]!.replace(/[^a-z0-9]/gi, "").slice(0, 2).toUpperCase() || "YO";

/** What the avatar opens: who is signed in, the pages that are not tabs, the look, lock and sign out. */
export function AccountMenu({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const auth = useAuth();
  const device = useDevice();
  const router = useRouter();
  const theme = useThemeChoice();
  const [leaving, setLeaving] = useState(false);
  const close = (): void => {
    setLeaving(false);
    onClose();
  };
  const go = (path: string) => () => {
    close();
    router.push(path as never);
  };
  const behind = device.sync === "offline" || device.sync === "syncing";
  return (
    <Sheet visible={visible} title={leaving ? "Sign out of this device?" : "Your account"} onClose={close}>
      {leaving ? (
        <SignOutPanel onStay={() => setLeaving(false)} />
      ) : (
        <>
          <View className="flex-row items-center gap-3">
            <View className="h-12 w-12 items-center justify-center rounded-full bg-primary-container">
              <Text variant="title-md" className="text-on-primary-container">
                {initialsOf(auth.vault?.email)}
              </Text>
            </View>
            <View className="flex-1">
              <Text variant="title-md" numberOfLines={1}>
                {auth.vault?.email ?? ""}
              </Text>
              <Text variant="body-sm" className="text-on-surface-variant">
                {SYNC_WORDS[device.sync]}
              </Text>
            </View>
            {behind ? <SecondaryButton label="Sync now" busyLabel="Syncing" loading={device.sync === "syncing"} onPress={() => void device.syncNow()} /> : null}
          </View>
          <View>
            <NavRow icon="account_balance" title="Sources and security" sub="Bank messages, statements, accounts, devices" onPress={go("/sources")} />
            <NavRow icon="receipt_long" tone="success" title="Monthly report" sub="The last month in a few sentences" onPress={go(`/report?month=${reportMonthFor(device.now())}`)} />
            <NavRow icon="notifications" tone="alert" title="Notifications" sub="Which alerts to be told about" onPress={go("/notifications")} />
            <NavRow icon="shield_lock" title="Password and sessions" sub="Fingerprint, password, where you are signed in" onPress={go("/security")} />
            <NavRow icon="help" tone="neutral" title="How this app works" sub="Step by step, in plain words" onPress={go("/how-it-works")} />
          </View>
          <FilterChips
            options={[
              { id: "system", label: "Same as device" },
              { id: "light", label: "Light" },
              { id: "dark", label: "Dark" },
            ]}
            selected={theme.choice}
            onSelect={theme.setChoice}
          />
          <LegalLinks center />
          <View className="flex-row gap-3">
            <View className="flex-1">
              <SecondaryButton label="Lock now" icon="lock" onPress={() => { close(); auth.lock(); }} />
            </View>
            <View className="flex-1">
              <SecondaryButton label="Sign out" icon="logout" onPress={() => setLeaving(true)} />
            </View>
          </View>
        </>
      )}
    </Sheet>
  );
}
