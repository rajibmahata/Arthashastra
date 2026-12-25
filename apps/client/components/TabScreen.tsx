import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState, type ReactNode } from "react";
import { Platform, RefreshControl, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { alertList } from "@arthashastra/core/src/views/index";
import { useAuth } from "../lib/auth-context";
import { useDevice, useView } from "../lib/device";
import { useTheme } from "../design/theme";
import { AccountMenu, initialsOf } from "./AccountMenu";
import { AppHeader, WIDE } from "./Chrome";
import { KeyboardScroll } from "./KeyboardScroll";
import { Loader } from "./Loader";
import { ErrorState, InfoBanner, Skeleton } from "./Surfaces";
import { Text } from "./Text";

/** Frame of every tab: header with the alerts bell and avatar, loading, error and not-synced states. */
export function TabScreen({ title, trailing, top, children }: { title: string; trailing?: ReactNode; /** Above the title, also while the data opens. */ top?: ReactNode; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const wide = useWindowDimensions().width >= WIDE;
  const column = `w-full ${wide ? "max-w-[720px]" : "max-w-[480px]"}`;
  const { vault } = useAuth();
  const device = useDevice();
  const alerts = useView((db, now) => alertList(db, now)).data;
  // Tabs keep their screens mounted; one that is not showing must also leave the page, or a screen reader reads all five.
  const [focused, setFocused] = useState(true);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  const [menu, setMenu] = useState(false);
  const { color } = useTheme();
  const [pulling, setPulling] = useState(false);
  const pull = (): void => {
    setPulling(true);
    void device.syncNow().finally(() => setPulling(false));
  };
  if (!focused) return null;
  return (
    <View className="flex-1 bg-background" style={{ paddingTop: insets.top }}>
      <View className="items-center">
        <View className={column}>
          <AppHeader hideTitle={wide} alertCount={alerts?.length ?? 0} avatarInitials={initialsOf(vault?.email)} onAlerts={() => router.push("/alerts")} onAvatar={() => setMenu(true)} />
        </View>
      </View>
      <KeyboardScroll tabIndex={0} contentContainerClassName="items-center px-4 pb-8 pt-2" {...(Platform.OS === "web" ? {} : { refreshControl: <RefreshControl refreshing={pulling} onRefresh={pull} colors={[color("primary")]} progressBackgroundColor={color("surface-container-lowest")} /> })}>
        <View className={`${column} gap-4`}>
          {top}
          <View className="flex-row items-center justify-between">
            <Text variant="headline-lg" accessibilityRole="header">
              {title}
            </Text>
            {trailing}
          </View>
          {device.sync === "offline" ? <InfoBanner tone="warning" text="Not synced. You see what this device has." actionLabel="Try again" onAction={() => void device.syncNow()} /> : null}
          {device.sync === "removed" ? <InfoBanner tone="alert" text="This device was removed from your account, so changes made here are not sent. Sign out and sign in again to bring it back." actionLabel="Account" onAction={() => setMenu(true)} /> : null}
          {device.phase === "opening" ? (
            <View className="gap-3">
              <Loader title="Opening your data" lines={["Unlocking it on this device", "Getting your latest changes", "Your connection is slow. Almost there"]} />
              <Skeleton height={96} />
            </View>
          ) : device.phase === "error" ? (
            <ErrorState text="Your data could not be opened on this device." onRetry={device.reopen} />
          ) : (
            children
          )}
        </View>
      </KeyboardScroll>
      <AccountMenu visible={menu} onClose={() => setMenu(false)} />
    </View>
  );
}
