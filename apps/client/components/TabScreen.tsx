import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState, type ReactNode } from "react";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { alertList } from "@arthashastra/core/src/views/index";
import { useAuth } from "../lib/auth-context";
import { useDevice, useView } from "../lib/device";
import { AppHeader } from "./Chrome";
import { KeyboardScroll } from "./KeyboardScroll";
import { ErrorState, InfoBanner, Skeleton } from "./Surfaces";
import { Text } from "./Text";
import { Loader, WorkBar } from "./WorkBar";

const initialsOf = (email: string | undefined): string => (email ?? "you").split("@")[0]!.replace(/[^a-z0-9]/gi, "").slice(0, 2).toUpperCase() || "YO";

/** Frame of every tab: header with the alerts bell and avatar, loading, error and not-synced states. */
export function TabScreen({ title, trailing, loading = false, children }: { title: string; trailing?: ReactNode; /** True while this screen numbers are being read: shows a loader. */ loading?: boolean; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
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
  // On the web an unfocused tab leaves the page. On the phone it stays drawn (hidden from screen readers), so coming
  // back from a detail page keeps the scroll position, the filter and the item you were on.
  if (!focused && Platform.OS === "web") return null;
  return (
    <View className="flex-1 bg-background" style={{ paddingTop: insets.top }} importantForAccessibility={focused ? "auto" : "no-hide-descendants"} accessibilityElementsHidden={!focused}>
      <View className="items-center">
        <View className="w-full max-w-[480px]">
          <AppHeader alertCount={alerts?.length ?? 0} avatarInitials={initialsOf(vault?.email)} onAlerts={() => router.push("/alerts")} onAvatar={() => router.push("/sources")} />
        </View>
      </View>
      <KeyboardScroll tabIndex={0} contentContainerClassName="items-center px-4 pb-8 pt-2">
        <View className="w-full max-w-[480px] gap-4">
          <View className="flex-row items-center justify-between">
            <Text variant="headline-lg" accessibilityRole="header">
              {title}
            </Text>
            {trailing}
          </View>
          {device.sync === "offline" ? <InfoBanner tone="warning" text="Not synced. You see what this device has." actionLabel="Try again" onAction={() => void device.syncNow()} /> : null}
          <WorkBar />
          {device.phase === "opening" || (loading && device.phase === "ready") ? (
            <View className="gap-3">
              <Loader label={device.phase === "opening" ? "Opening your data" : `Loading ${title.toLowerCase()}`} />
              <Skeleton height={160} />
              <Skeleton height={96} />
              <Skeleton height={96} />
            </View>
          ) : device.phase === "error" ? (
            <ErrorState text="Your data could not be opened on this device." />
          ) : (
            children
          )}
        </View>
      </KeyboardScroll>
    </View>
  );
}
