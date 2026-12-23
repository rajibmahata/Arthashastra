import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Platform, View } from "react-native";
import Svg, { Circle } from "react-native-svg";
import { useTheme } from "../design/theme";
import type { ColorToken } from "../design/tokens";
import { Icon } from "./Icon";
import { Text } from "./Text";

const TURN_MS = 1100;

/** True when the person asked their device for less motion. */
function useStill(): boolean {
  const [still, setStill] = useState(false);
  useEffect(() => {
    let here = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((on) => here && setStill(on), () => undefined);
    return () => {
      here = false;
    };
  }, []);
  return still;
}

/** A quarter arc that turns. In a browser the turn is CSS, which keeps moving while a password is being worked out. */
export function Spinner({ size = 20, tone = "primary", stroke = 2.5 }: { size?: number; tone?: ColorToken; stroke?: number }) {
  const { color } = useTheme();
  const still = useStill();
  const turn = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (still || Platform.OS === "web") return undefined;
    const loop = Animated.loop(Animated.timing(turn, { toValue: 1, duration: TURN_MS, easing: Easing.linear, useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [still, turn]);
  const r = (size - stroke) / 2;
  const round = 2 * Math.PI * r;
  const arc = (
    <Svg width={size} height={size}>
      <Circle cx={size / 2} cy={size / 2} r={r} stroke={color(tone)} strokeOpacity={0.2} strokeWidth={stroke} fill="none" />
      <Circle cx={size / 2} cy={size / 2} r={r} stroke={color(tone)} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={`${round * 0.28} ${round}`} fill="none" />
    </Svg>
  );
  if (Platform.OS === "web") return <View className={still ? undefined : "animate-spin"}>{arc}</View>;
  return <Animated.View style={{ transform: [{ rotate: turn.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] }) }] }}>{arc}</Animated.View>;
}

/** Later lines take the place of the first when the wait is long, so a slow connection does not look like a stuck app. */
function useLine(lines: readonly string[]): string {
  const [at, setAt] = useState(0);
  useEffect(() => {
    if (at >= lines.length - 1) return undefined;
    const t = setTimeout(() => setAt((n) => n + 1), 4000);
    return () => clearTimeout(t);
  }, [at, lines.length]);
  return lines[Math.min(at, lines.length - 1)] ?? "";
}

/** The mark of the app inside a turning ring, what is happening, and a line that changes when it takes long. */
export function Loader({ title, lines = [] }: { title: string; lines?: readonly string[] }) {
  const line = useLine(lines);
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={title} className="items-center gap-4 px-6 py-8">
      <View className="h-[88px] w-[88px] items-center justify-center">
        <View className="absolute">
          <Spinner size={88} stroke={4} />
        </View>
        <View className="h-14 w-14 items-center justify-center rounded-full bg-primary-container">
          <Icon name="account_balance_wallet" size={28} tone="on-primary-container" />
        </View>
      </View>
      <View className="items-center gap-1">
        <Text variant="title-lg" className="text-center">
          {title}
        </Text>
        {line ? (
          <Text variant="body-md" className="text-center text-on-surface-variant">
            {line}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

/** The whole screen, while the app finds out who is signed in. */
export function LoadingScreen({ title = "Opening Arthashastra" }: { title?: string }) {
  return (
    <View className="flex-1 items-center justify-center bg-background">
      <Loader title={title} />
    </View>
  );
}
