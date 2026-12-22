import { useRouter } from "expo-router";
import { useEffect, type ReactNode } from "react";
import { BackHandler, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "./Icon";
import { KeyboardScroll } from "./KeyboardScroll";
import { goBack } from "../lib/nav";
import { Text } from "./Text";
import { Loader, WorkBar } from "./WorkBar";

/**
 * A page opened from another screen: back arrow, title, and content no wider than 480 px.
 * The phone back button does the same as the arrow. Without this, Android pops the root
 * navigator, which remounts the tabs at Home instead of the screen the page was opened from.
 */
export function SubScreen({ title, subtitle, back = "/sources", loading = false, children }: { title: string; subtitle?: string; back?: string; /** True while the numbers for this page are being read: shows a loader in place of the content. */ loading?: boolean; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      goBack(router, back);
      return true;
    });
    return () => sub.remove();
  }, [router, back]);
  return (
    <View className="flex-1 bg-background" style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}>
      <KeyboardScroll tabIndex={0} contentContainerClassName="items-center px-4 pb-8 pt-2" keyboardShouldPersistTaps="handled">
        <View className="w-full max-w-[480px] gap-4">
          <View className="flex-row items-center gap-2">
            <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={() => goBack(router, back)} className="h-11 w-11 items-center justify-center rounded-full">
              <Icon name="arrow_back" />
            </Pressable>
            <Text variant="headline-md" accessibilityRole="header">
              {title}
            </Text>
          </View>
          {subtitle ? (
            <Text variant="body-md" className="text-on-surface-variant">
              {subtitle}
            </Text>
          ) : null}
          <WorkBar />
          {loading ? <Loader label={`Loading ${title.toLowerCase()}`} /> : children}
        </View>
      </KeyboardScroll>
    </View>
  );
}
