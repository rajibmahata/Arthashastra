// The three pictures of the introduction. The Google Play graphics use the same ones (scripts/play-graphics.mjs).
// All names and amounts are made up. They sit on the deep teal, so they look the same in light and dark.
import type { ReactNode } from "react";
import { View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { COLORS } from "../design/tokens";
import { LightArea } from "../design/theme";
import { Ring } from "./HomeParts";
import { Icon, type IconName } from "./Icon";
import { IconTile, type TileTone } from "./ScreenParts";
import { Money, Text } from "./Text";

const LINE = COLORS.dark.primary;
const WARM = COLORS.dark.secondary;
const TRACK = "rgba(150,208,214,0.2)";
const SHADOW = { boxShadow: "0px 8px 22px rgba(0,20,22,0.28)" } as const;

/** The rupee sign of the app icon. */
export function Rupee({ size, color = "#FFFFFF" }: { size: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="330 260 370 480">
      {["M372 330H652", "M372 428H652", "M372 330H488C598 330 598 524 488 524H372", "M388 524L626 702"].map((d) => (
        <Path key={d} d={d} stroke={color} strokeWidth={58} strokeLinecap="round" strokeLinejoin="round" fill="none" />
      ))}
    </Svg>
  );
}

function Frame({ label, children }: { label: string; children: ReactNode }) {
  return (
    <LightArea>
      <View accessible accessibilityRole="image" accessibilityLabel={label} style={{ width: 340, height: 320 }} className="self-center">
        {children}
      </View>
    </LightArea>
  );
}

function Chip({ icon, tone, label, amount, at }: { icon: IconName; tone: TileTone; label: string; amount: string; at: { left?: number; right?: number; top: number } }) {
  return (
    <View style={[{ position: "absolute" }, at, SHADOW]} className="flex-row items-center gap-2 rounded-lg bg-surface-container-lowest py-2 pl-2 pr-3">
      <IconTile icon={icon} tone={tone} size={32} />
      <View>
        <Text variant="body-sm" className="text-on-surface-variant">
          {label}
        </Text>
        <Money text={amount} variant="label-lg" />
      </View>
    </View>
  );
}

function MonthArt() {
  return (
    <Frame label="A ring that shows the month, with salary, food, rent and savings around it">
      <View style={{ position: "absolute", left: 72, top: 60, width: 196, height: 196 }} className="items-center justify-center">
        <Svg width={196} height={196} style={{ position: "absolute" }}>
          <Ring size={196} stroke={20} pct={52} color={LINE} track={TRACK} />
        </Svg>
        <Svg width={140} height={140} style={{ position: "absolute" }}>
          <Ring size={140} stroke={14} pct={70} color={WARM} track="rgba(255,180,168,0.18)" />
        </Svg>
        <Rupee size={60} />
      </View>
      <Chip icon="payments" tone="success" label="Salary" amount="₹60,000" at={{ left: 2, top: 14 }} />
      <Chip icon="restaurant" tone="warning" label="Food" amount="₹6,240" at={{ right: 0, top: 42 }} />
      <Chip icon="home" tone="teal" label="Rent" amount="₹14,000" at={{ left: 0, top: 226 }} />
      <Chip icon="trending_up" tone="brown" label="SIP" amount="₹5,000" at={{ right: 2, top: 250 }} />
    </Frame>
  );
}

function ReadArt() {
  const rows: { icon: IconName; tone: TileTone; name: string; kind: string; amount: string }[] = [
    { icon: "restaurant", tone: "warning", name: "Swiggy", kind: "Food", amount: "₹540" },
    { icon: "bolt", tone: "teal", name: "Electricity bill", kind: "Bills", amount: "₹1,180" },
  ];
  return (
    <Frame label="A bank message and a bank statement turn into a list of payments with names and kinds">
      <View style={[{ position: "absolute", left: 0, top: 8, width: 192 }, SHADOW]} className="gap-1 rounded-lg bg-surface-container-lowest p-3">
        <View className="flex-row items-center gap-1.5">
          <Icon name="sms" size={18} tone="primary" />
          <Text variant="label-md" className="text-on-surface-variant">
            Bank message
          </Text>
        </View>
        <Text variant="body-sm">Rs 540.00 debited from A/c xx1234 to SWIGGY</Text>
      </View>
      <View style={[{ position: "absolute", right: 0, top: 30, width: 118 }, SHADOW]} className="gap-2 rounded-lg bg-surface-container-lowest p-3">
        <View className="flex-row items-center gap-1.5">
          <Icon name="receipt_long" size={18} tone="tertiary" />
          <Text variant="label-md" className="text-on-surface-variant">
            Statement
          </Text>
        </View>
        {[94, 70, 84, 56].map((w) => (
          <View key={w} style={{ width: w }} className="h-1.5 rounded-full bg-surface-container-high" />
        ))}
      </View>
      <Svg width={340} height={64} style={{ position: "absolute", left: 0, top: 132 }}>
        <Path d="M96 0C96 28 170 18 170 50M282 12C282 38 170 24 170 50M160 42l10 11 10-11" stroke={LINE} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" fill="none" />
      </Svg>
      <View style={[{ position: "absolute", left: 20, top: 196, width: 300 }, SHADOW]} className="rounded-lg bg-surface-container-lowest px-3 py-1">
        {rows.map((r) => (
          <View key={r.name} className="flex-row items-center gap-3 py-2">
            <IconTile icon={r.icon} tone={r.tone} size={32} />
            <View className="flex-1">
              <Text variant="label-lg">{r.name}</Text>
              <Text variant="body-sm" className="text-on-surface-variant">
                {r.kind}
              </Text>
            </View>
            <Money text={r.amount} variant="label-lg" />
          </View>
        ))}
      </View>
    </Frame>
  );
}

function LockArt() {
  const tiles: [IconName, TileTone][] = [
    ["restaurant", "warning"],
    ["home", "teal"],
    ["bolt", "success"],
  ];
  return (
    <Frame label="Your phone shows your money. Our server only holds a locked copy">
      <View style={{ position: "absolute", left: 4, top: 18, width: 142, height: 280 }} className="rounded-[28px] bg-inverse-surface p-[7px]">
        <View className="flex-1 gap-2 rounded-[22px] bg-background p-2.5">
          <View className="rounded-md bg-primary-container p-2.5">
            <Text variant="label-sm" className="text-on-primary-container">
              Left this month
            </Text>
            <Money text="₹24,300" variant="title-lg" className="text-on-primary-container" />
          </View>
          {tiles.map(([icon, tone]) => (
            <View key={icon} className="flex-row items-center gap-2">
              <IconTile icon={icon} tone={tone} size={32} />
              <View className="h-2 flex-1 rounded-full bg-surface-dim" />
            </View>
          ))}
          <View className="flex-1 flex-row items-end justify-center gap-1.5 pb-1">
            <Icon name="fingerprint" size={20} tone="primary" />
            <Text variant="label-md" className="text-primary">
              Only you
            </Text>
          </View>
        </View>
      </View>
      <View style={{ position: "absolute", left: 154, top: 122, width: 60 }} className="items-center gap-2">
        <View className="h-[52px] w-[52px] items-center justify-center rounded-full bg-inverse-primary">
          <Icon name="lock" size={28} tone="primary" />
        </View>
        <Svg width={60} height={16}>
          <Path d="M4 8h50M46 2l8 6-8 6" stroke={LINE} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </Svg>
      </View>
      <View style={{ position: "absolute", right: 0, top: 84, width: 116, borderColor: "rgba(150,208,214,0.5)" }} className="items-center gap-2 rounded-lg border-2 px-2 py-3.5">
        <Icon name="dns" size={34} tone="inverse-primary" />
        <Text variant="label-md" className="text-on-primary-container">
          Our server
        </Text>
        <Text variant="mono-sm" className="text-on-primary-container">
          x8f2…a91c
        </Text>
        <Text variant="mono-sm" className="text-on-primary-container">
          b07e…44d1
        </Text>
        <Text variant="body-sm" className="text-on-primary-container">
          Locked copy
        </Text>
      </View>
    </Frame>
  );
}

const ART = [MonthArt, ReadArt, LockArt] as const;
export function IntroArt({ page }: { page: 0 | 1 | 2 }) {
  const Art = ART[page];
  return <Art />;
}
