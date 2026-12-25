import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { BackHandler, Platform, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { IntroArt, PrimaryButton, Rupee, Text } from "../../components";
import { INTRO, markIntroSeen } from "../../lib/intro";

type Page = 0 | 1 | 2;
const LAST = 2;

/** What the app is for, in three short pages. Shown once, the first time the phone app is opened. */
export default function Intro() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [page, setPage] = useState<Page>(0);
  const go = (to: number): void => setPage(Math.max(0, Math.min(LAST, to)) as Page);
  const leave = (path: "/create-account" | "/sign-in"): void => {
    void markIntroSeen();
    router.replace(path);
  };
  useEffect(() => {
    if (Platform.OS === "web" || page === 0) return; // on the first page, back leaves the app as usual
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      setPage((page - 1) as Page);
      return true;
    });
    return () => sub.remove();
  }, [page]);
  const from = useRef<{ x: number; y: number } | null>(null);
  const it = INTRO[page];
  return (
    <View
      className="flex-1 bg-primary-container"
      style={{ paddingTop: insets.top }}
      onTouchStart={(e) => (from.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY })}
      onTouchEnd={(e) => {
        const dx = e.nativeEvent.pageX - (from.current?.x ?? e.nativeEvent.pageX);
        const dy = e.nativeEvent.pageY - (from.current?.y ?? e.nativeEvent.pageY);
        if (Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(dy)) go(page + (dx < 0 ? 1 : -1));
      }}
    >
      <ScrollView contentContainerClassName="flex-grow">
        <View className="gap-3 px-5 pb-9 pt-3">
          <View className="min-h-[44px] flex-row items-center justify-between">
            <View className="flex-row items-center gap-3">
              <View className="h-10 w-10 items-center justify-center rounded-md bg-on-primary-container/15">
                <Rupee size={22} />
              </View>
              <Text variant="title-lg" className="text-on-primary-container">
                Arthashastra
              </Text>
            </View>
            {page < LAST ? (
              <Pressable accessibilityRole="button" onPress={() => go(LAST)} className="min-h-[44px] justify-center px-2">
                <Text variant="label-lg" className="text-on-primary-container">
                  Skip
                </Text>
              </Pressable>
            ) : null}
          </View>
          <IntroArt page={page} />
        </View>
        <View className="-mt-5 flex-1 items-center rounded-t-xl bg-background px-5 pt-6" style={{ paddingBottom: insets.bottom + 24 }}>
          <View className="w-full max-w-[420px] flex-1 gap-4">
            <View accessible accessibilityRole="image" accessibilityLabel={`Page ${page + 1} of ${INTRO.length}`} className="flex-row gap-1.5">
              {INTRO.map((p, i) => (
                <View key={p.title} className={`h-2 rounded-full ${i === page ? "w-6 bg-primary" : "w-2 bg-outline-variant"}`} />
              ))}
            </View>
            <View accessibilityLiveRegion="polite" className="gap-2">
              <Text variant="headline-lg" accessibilityRole="header">
                {it.title}
              </Text>
              <Text variant="body-lg" className="text-on-surface-variant">
                {it.text}
              </Text>
            </View>
            <View className="min-h-[16px] flex-1" />
            {page < LAST ? (
              <PrimaryButton large label="Next" onPress={() => go(page + 1)} />
            ) : (
              <>
                <PrimaryButton large label="Create my account" onPress={() => leave("/create-account")} />
                <Pressable accessibilityRole="button" onPress={() => leave("/sign-in")} className="min-h-[44px] items-center justify-center">
                  <Text variant="label-lg" className="text-primary">
                    I already have an account
                  </Text>
                </Pressable>
              </>
            )}
          </View>
        </View>
      </ScrollView>
    </View>
  );
}
