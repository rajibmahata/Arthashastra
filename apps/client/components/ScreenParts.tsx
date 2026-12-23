// Shared look for every screen after Home (CR-043): the teal hero, icon tiles, share rings, section and day headers,
// small status chips. They only draw; data and actions come from the screens.
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import Svg from "react-native-svg";
import { useTheme } from "../design/theme";
import { formatINR } from "../lib/format";
import { Ring } from "./HomeParts";
import { Icon, type IconName } from "./Icon";
import { Money, Text } from "./Text";

export type TileTone = "teal" | "alert" | "brown" | "warning" | "success" | "neutral";

const TILE: Record<TileTone, { bg: string; icon: "on-primary-container" | "on-secondary-container" | "on-tertiary-container" | "on-warning-container" | "on-success-container" | "on-surface-variant" }> = {
  teal: { bg: "bg-primary-container", icon: "on-primary-container" },
  alert: { bg: "bg-secondary-container", icon: "on-secondary-container" },
  brown: { bg: "bg-tertiary-container", icon: "on-tertiary-container" },
  warning: { bg: "bg-warning-container", icon: "on-warning-container" },
  success: { bg: "bg-success-container", icon: "on-success-container" },
  neutral: { bg: "bg-surface-container-high", icon: "on-surface-variant" },
};

/** A rounded square with an icon, the same on every list row and tile. */
export function IconTile({ icon, tone = "neutral", size = 40 }: { icon: IconName; tone?: TileTone; size?: 32 | 40 | 56 }) {
  const t = TILE[tone];
  const box = size === 56 ? "h-14 w-14 rounded-lg" : size === 32 ? "h-8 w-8 rounded-md" : "h-10 w-10 rounded-md";
  return (
    <View className={`items-center justify-center ${box} ${t.bg}`}>
      <Icon name={icon} size={size === 56 ? 28 : size === 32 ? 18 : 22} tone={t.icon} />
    </View>
  );
}

export type RingTone = "primary" | "secondary" | "tertiary" | "warning" | "success";

/** A share of a whole as a small ring with the percentage inside. */
export function ShareRing({ pct, tone = "primary", size = 44 }: { pct: number; tone?: RingTone; size?: number }) {
  const { color } = useTheme();
  const shown = Math.round(Math.min(100, Math.max(0, pct)));
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={`${shown} percent`} style={{ width: size, height: size }} className="items-center justify-center">
      <Svg width={size} height={size} style={{ position: "absolute" }}>
        <Ring size={size} stroke={size > 50 ? 7 : 6} pct={shown} color={color(tone)} track={color("surface-container-high")} />
      </Svg>
      <Text variant="label-sm" tabular className="text-on-surface-variant">
        {shown}%
      </Text>
    </View>
  );
}

/** The teal card that opens a screen: a small label, one big number, a line under it, then anything the screen adds. */
export function Hero({ label, value, sub, side, children }: { label: string; value: string; sub?: string; side?: ReactNode; children?: ReactNode }) {
  return (
    <View className="gap-4 overflow-hidden rounded-xl bg-primary-container p-5">
      <View className="flex-row items-start justify-between gap-3">
        <View className="flex-1">
          <Text variant="label-md" className="text-on-primary-container">
            {label}
          </Text>
          <Money text={value} variant="display-lg-mobile" className="text-on-primary-container" />
          {sub ? (
            <Text variant="body-md" className="text-on-primary-container">
              {sub}
            </Text>
          ) : null}
        </View>
        {side}
      </View>
      {children}
    </View>
  );
}

/** A pale chip that sits on the hero. */
export function HeroChip({ text }: { text: string }) {
  return (
    <Text variant="label-md" className="self-start rounded-full bg-on-primary-container/15 px-3 py-1 text-on-primary-container">
      {text}
    </Text>
  );
}

export function SectionHeader({ title, trailing, onTrailing }: { title: string; trailing?: string; onTrailing?: () => void }) {
  return (
    <View className="flex-row items-baseline justify-between pt-1">
      <Text variant="title-lg" accessibilityRole="header">
        {title}
      </Text>
      {trailing ? (
        onTrailing ? (
          <Pressable accessibilityRole="button" onPress={onTrailing} className="min-h-[44px] justify-center">
            <Text variant="label-lg" className="text-primary">
              {trailing}
            </Text>
          </Pressable>
        ) : (
          <Text variant="label-lg" className="text-on-surface-variant">
            {trailing}
          </Text>
        )
      ) : null}
    </View>
  );
}

/** A small upper-case label that names a group of rows. */
export function GroupLabel({ text }: { text: string }) {
  return (
    <Text variant="label-md" accessibilityRole="header" className="-mb-2 px-1 text-on-surface-variant">
      {text}
    </Text>
  );
}

/** Day name on the left and what moved that day on the right, above the card of that day. */
export function DayHeader({ label, paise }: { label: string; paise: number | null }) {
  return (
    <View className="-mb-2 flex-row items-baseline justify-between px-1 pt-1">
      <Text variant="label-md" className="text-on-surface-variant">
        {label}
      </Text>
      {paise === null ? null : <Money text={formatINR(paise, { signed: true })} variant="label-md" className={paise > 0 ? "text-success" : "text-on-surface-variant"} />}
    </View>
  );
}

export type ChipTone = "good" | "warn" | "bad" | "neutral" | "primary";
const CHIP: Record<ChipTone, string> = {
  good: "bg-success-container text-on-success-container",
  warn: "bg-warning-container text-on-warning-container",
  bad: "bg-secondary-container text-on-secondary-container",
  neutral: "bg-surface-container-high text-on-surface-variant",
  primary: "bg-primary-container text-on-primary-container",
};

export function StatusChip({ text, tone = "neutral" }: { text: string; tone?: ChipTone }) {
  return (
    <Text variant="label-sm" className={`self-start rounded-full px-2.5 py-0.5 ${CHIP[tone]}`}>
      {text}
    </Text>
  );
}

/** A tappable banner row, for things that need the person: labels to pick, files to check. */
export function ActionBanner({ icon, tone = "warning", title, text, onPress }: { icon: IconName; tone?: "warning" | "alert" | "info"; title: string; text?: string; onPress: () => void }) {
  const bg = tone === "alert" ? "bg-secondary-container" : tone === "info" ? "bg-primary-container" : "bg-warning-container";
  const fg = tone === "alert" ? "text-on-secondary-container" : tone === "info" ? "text-on-primary-container" : "text-on-warning-container";
  const ic = tone === "alert" ? "on-secondary-container" : tone === "info" ? "on-primary-container" : "on-warning-container";
  return (
    <Pressable accessibilityRole="button" onPress={onPress} className={`min-h-[56px] flex-row items-center gap-3 rounded-lg p-4 active:opacity-90 ${bg}`}>
      <Icon name={icon} size={22} tone={ic} />
      <View className="flex-1">
        <Text variant="title-md" className={fg}>
          {title}
        </Text>
        {text ? (
          <Text variant="body-sm" className={fg}>
            {text}
          </Text>
        ) : null}
      </View>
      <Icon name="chevron_right" size={20} tone={ic} />
    </Pressable>
  );
}

/** A tile in a two column grid: icon, a ring, a number and a name. */
export function StatGridTile({ icon, tone, pct, ringTone, value, label }: { icon: IconName; tone: TileTone; pct: number; ringTone: RingTone; value: string; label: string }) {
  return (
    <View accessible accessibilityLabel={`${label}, ${value}`} className="w-[48.5%] gap-3 rounded-lg bg-surface-container-lowest p-4">
      <View className="flex-row items-center justify-between">
        <IconTile icon={icon} tone={tone} />
        <ShareRing pct={pct} tone={ringTone} />
      </View>
      <View>
        <Money text={value} variant="headline-md" />
        <Text variant="body-sm" className="text-on-surface-variant">
          {label}
        </Text>
      </View>
    </View>
  );
}
