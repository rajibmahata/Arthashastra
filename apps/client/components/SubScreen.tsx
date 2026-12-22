import { useRouter } from "expo-router";
import { useEffect, type ReactNode } from "react";
import { BackHandler, Platform, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "./Icon";
import { KeyboardScroll } from "./KeyboardScroll";
import { Text } from "./Text";

/**
 * A page opened from another screen: back arrow, title, and content no wider than 480 px.
 * The phone back button does the same as the arrow. Without this, Android pops the root
 * navigator, which remounts the tabs at Home instead of the screen the page was opened from.
 */
export function SubScreen({ title, subtitle, back = "/sources", children }: { title: string; subtitle?: string; back?: string; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  useEffect(() => {
    if (Platform.OS === "web") return; // the browser has its own back button
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      router.replace(back as never);
      return true;
    });
    return () => sub.remove();
  }, [router, back]);
  return (
    <View className="flex-1 bg-background" style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}>
      <KeyboardScroll tabIndex={0} contentContainerClassName="items-center px-4 pb-8 pt-2" keyboardShouldPersistTaps="handled">
        <View className="w-full max-w-[480px] gap-4">
          <View className="flex-row items-center gap-2">
            <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={() => router.replace(back as never)} className="h-11 w-11 items-center justify-center rounded-full">
              <Icon name="arrow_back" />
            </Pressable>
            <Text variant="headline-md" accessibilityRole="header" className="flex-1">
              {title}
            </Text>
          </View>
          {subtitle ? (
            <Text variant="body-md" className="text-on-surface-variant">
              {subtitle}
            </Text>
          ) : null}
          {children}
        </View>
      </KeyboardScroll>
    </View>
  );
}
