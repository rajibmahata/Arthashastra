import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState, type ReactNode } from "react";
import { useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { alertList } from "@arthashastra/core/src/views/index";
import { useAuth } from "../lib/auth-context";
import { useDevice, useView } from "../lib/device";
import { AppHeader, WIDE } from "./Chrome";
import { KeyboardScroll } from "./KeyboardScroll";
import { ErrorState, InfoBanner, Skeleton } from "./Surfaces";
import { Text } from "./Text";

const initialsOf = (email: string | undefined): string => (email ?? "you").split("@")[0]!.replace(/[^a-z0-9]/gi, "").slice(0, 2).toUpperCase() || "YO";

/** Frame of every tab: header with the alerts bell and avatar, loading, error and not-synced states. */
export function TabScreen({ title, trailing, children }: { title: string; trailing?: ReactNode; children: ReactNode }) {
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
  if (!focused) return null;
  return (
    <View className="flex-1 bg-background" style={{ paddingTop: insets.top }}>
      <View className="items-center">
        <View className={column}>
          <AppHeader hideTitle={wide} alertCount={alerts?.length ?? 0} avatarInitials={initialsOf(vault?.email)} onAlerts={() => router.push("/alerts")} onAvatar={() => router.push("/sources")} />
        </View>
      </View>
      <KeyboardScroll tabIndex={0} contentContainerClassName="items-center px-4 pb-8 pt-2">
        <View className={`${column} gap-4`}>
          <View className="flex-row items-center justify-between">
            <Text variant="headline-lg" accessibilityRole="header">
              {title}
            </Text>
            {trailing}
          </View>
          {device.sync === "offline" ? <InfoBanner tone="warning" text="Not synced. You see what this device has." actionLabel="Try again" onAction={() => void device.syncNow()} /> : null}
          {device.phase === "opening" ? (
            <View className="gap-3">
              <Skeleton height={160} />
              <Skeleton height={96} />
              <Skeleton height={96} />
            </View>
          ) : device.phase === "error" ? (
            <ErrorState text="Your data could not be opened on this device." onRetry={device.reopen} />
          ) : (
            children
          )}
        </View>
      </KeyboardScroll>
    </View>
  );
}
