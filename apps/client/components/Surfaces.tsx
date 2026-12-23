import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import type { FlowGroup } from "@arthashastra/core/src/views/index";
import { formatINR } from "../lib/format";
import { Icon, type IconName } from "./Icon";
import { Money, Text } from "./Text";

/** Tonal card: no border, no shadow. Step the surface instead. */
export function Card({ children, tone = "lowest", onPress, label }: { children: ReactNode; tone?: "lowest" | "low" | "primary"; onPress?: () => void; label?: string }) {
  const bg = tone === "primary" ? "bg-primary-container" : tone === "low" ? "bg-surface-container-low" : "bg-surface-container-lowest";
  const cls = `rounded-lg p-4 ${bg}`;
  if (!onPress) return <View className={cls}>{children}</View>;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} className={`${cls} active:opacity-90`}>
      {children}
    </Pressable>
  );
}

export type Tone = "warning" | "success" | "alert" | "info";
const TONES: Record<Tone, { bg: string; fg: string; icon: IconName }> = {
  warning: { bg: "bg-warning-container", fg: "text-on-warning-container", icon: "warning" },
  success: { bg: "bg-success-container", fg: "text-on-success-container", icon: "check_circle" },
  alert: { bg: "bg-secondary-container", fg: "text-on-secondary-container", icon: "error" },
  info: { bg: "bg-surface-container-high", fg: "text-on-surface", icon: "info" },
};

export function InfoBanner({ tone = "info", text, actionLabel, onAction }: { tone?: Tone; text: string; actionLabel?: string; onAction?: () => void }) {
  const t = TONES[tone];
  return (
    <View accessibilityRole="alert" className={`flex-row items-center gap-3 rounded-md p-3 ${t.bg}`}>
      <Icon name={t.icon} size={20} tone="on-surface" />
      <Text variant="body-md" className={`flex-1 ${t.fg}`}>
        {text}
      </Text>
      {actionLabel ? (
        <Pressable accessibilityRole="button" onPress={onAction} className="min-h-[44px] justify-center px-2">
          <Text variant="label-lg" className="text-primary">
            {actionLabel}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function OfflineBanner() {
  return <InfoBanner tone="warning" text="You are offline. Your data is safe on this device and will sync when you are back." />;
}

export function StatTile({ label, valuePaise, tone = "neutral", compact = true }: { label: string; valuePaise: number; tone?: "neutral" | "good" | "warn"; compact?: boolean }) {
  const color = tone === "good" ? "text-success" : tone === "warn" ? "text-warning" : "text-on-surface";
  return (
    <View className="flex-1 rounded-md bg-surface-container-low p-3">
      <Text variant="label-md" className="text-on-surface-variant">
        {label}
      </Text>
      <Money text={formatINR(valuePaise, { compact })} variant="headline-md" className={color} />
    </View>
  );
}

export type SegmentTone = "primary" | "tertiary" | "secondary" | "warning" | "outline" | "neutral" | "success";
/** Whole class names, so the Tailwind scan sees them. */
const SEGMENT_BG: Record<SegmentTone, string> = {
  primary: "bg-primary",
  tertiary: "bg-tertiary",
  secondary: "bg-secondary",
  warning: "bg-warning",
  outline: "bg-outline",
  neutral: "bg-outline-variant",
  success: "bg-success",
};

export interface Segment {
  flow: string;
  paise: number;
  pct: number;
  tone: SegmentTone;
  /** The part of spend it stands for. Left over has none. */
  group?: FlowGroup;
}

/** Where the money went: flex segments whose widths come from the data; legend sums to 100. */
export function MoneyFlowBar({ segments, onPick }: { segments: Segment[]; /** Opens the payments behind a part. */ onPick?: (segment: Segment) => void }) {
  const shown = segments.filter((s) => s.pct > 0);
  return (
    <View>
      <View accessibilityRole="image" accessibilityLabel={shown.map((s) => `${s.flow} ${s.pct} percent`).join(", ")} className="h-3 flex-row overflow-hidden rounded-full bg-surface-container-high">
        {shown.map((s) => (
          <View key={s.flow} style={{ flex: s.pct }} className={SEGMENT_BG[s.tone]} />
        ))}
      </View>
      <View className={`flex-row flex-wrap gap-x-4 ${onPick ? "mt-1" : "mt-3 gap-y-2"}`}>
        {shown.map((s) => {
          const inside = (
            <>
              <View className={`h-2 w-2 rounded-full ${SEGMENT_BG[s.tone]}`} />
              <Text variant="body-sm" className="text-on-surface-variant">
                {s.flow} {s.pct}%
              </Text>
            </>
          );
          return onPick ? (
            <Pressable key={s.flow} accessibilityRole="button" onPress={() => onPick(s)} className="min-h-[44px] flex-row items-center gap-2">
              {inside}
            </Pressable>
          ) : (
            <View key={s.flow} className="flex-row items-center gap-2">
              {inside}
            </View>
          );
        })}
      </View>
    </View>
  );
}

export function Skeleton({ height = 16, width = "100%" }: { height?: number; width?: number | `${number}%` }) {
  // No shimmer loop: the design allows no looping motion.
  return <View accessibilityRole="progressbar" accessibilityLabel="Loading" style={{ height, width }} className="rounded-md bg-surface-container-high" />;
}

export function EmptyState({ icon = "info", title, text, children }: { icon?: IconName; title: string; text: string; children?: ReactNode }) {
  return (
    <View className="items-center gap-3 px-6 py-10">
      <Icon name={icon} size={40} tone="outline" />
      <Text variant="title-lg" className="text-center text-on-surface">
        {title}
      </Text>
      <Text variant="body-md" className="text-center text-on-surface-variant">
        {text}
      </Text>
      {children}
    </View>
  );
}

export function ErrorState({ title = "Something went wrong", text, onRetry }: { title?: string; text: string; onRetry?: () => void }) {
  return (
    <EmptyState icon="error" title={title} text={text}>
      {onRetry ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Try again" onPress={onRetry} className="min-h-[44px] justify-center rounded-full bg-primary px-6">
          <Text variant="label-lg" className="text-on-primary">
            Try again
          </Text>
        </Pressable>
      ) : null}
    </EmptyState>
  );
}

export function DividerLabel({ text }: { text: string }) {
  return (
    <View className="flex-row items-center gap-3">
      <View className="h-px flex-1 bg-outline-variant" />
      <Text variant="label-md" className="text-on-surface-variant">
        {text}
      </Text>
      <View className="h-px flex-1 bg-outline-variant" />
    </View>
  );
}
