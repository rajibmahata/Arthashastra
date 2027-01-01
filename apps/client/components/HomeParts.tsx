// Home dashboard parts (CR-042): the teal hero, quick actions, insight cards, category tiles, the week strip and
// the savings card. Data comes from the device database; these only draw it.
import type { ReactNode } from "react";
import { Pressable, ScrollView, View } from "react-native";
import Svg, { Circle } from "react-native-svg";
import type { CategorySpend } from "@arthashastra/core/src/views/spend";
import { COLORS } from "../design/tokens";
import { useTheme } from "../design/theme";
import { formatINR, percent } from "../lib/format";
import type { MonthPace, WeekDay } from "../lib/home";
import { Icon, type IconName } from "./Icon";
import { MoneyFlowBar, type Segment } from "./Surfaces";
import { Tappable } from "./Rows";
import { Money, Text } from "./Text";

// The hero is the same deep teal in both themes, so its rings use the colours made for dark surfaces.
const RING_BUDGET = COLORS.dark.primary;
const RING_MONTH = COLORS.dark.secondary;

export function Ring({ size, stroke, pct, color, track }: { size: number; stroke: number; pct: number; color: string; track: string }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const filled = (Math.min(100, Math.max(0, pct)) / 100) * c;
  return (
    <>
      <Circle cx={size / 2} cy={size / 2} r={r} stroke={track} strokeWidth={stroke} fill="none" />
      {filled > 0 ? (
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={color}
          strokeWidth={stroke}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${filled} ${c}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      ) : null}
    </>
  );
}

/** Budget used against month gone: two rings, the outer for money, the inner for days. */
function PaceRing({ pace }: { pace: MonthPace }) {
  const used = pace.budgetUsedPct ?? 0;
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={`${used} percent of income spent, ${pace.monthGonePct} percent of the month gone`}
      className="h-[88px] w-[88px] items-center justify-center"
    >
      <Svg width={88} height={88} style={{ position: "absolute" }}>
        <Ring size={88} stroke={10} pct={used} color={RING_BUDGET} track={COLORS.light["primary"]} />
      </Svg>
      <Svg width={56} height={56} style={{ position: "absolute" }}>
        <Ring size={56} stroke={5} pct={pace.monthGonePct} color={RING_MONTH} track={COLORS.light["primary"]} />
      </Svg>
      <Money text={`${used}%`} variant="label-lg" className="text-on-primary-container" />
    </View>
  );
}

/** A small number on the hero. With onPress it opens the payments behind it, and shows an arrow that says so. */
export function HeroStat({ label, paise, onPress }: { label: string; paise: number; onPress?: () => void }) {
  return (
    <Tappable onPress={onPress} className="min-h-[52px] flex-1 rounded-md bg-on-primary-container/10 px-3 py-2">
      <View className="flex-row items-center justify-between">
        <Text variant="label-sm" className="text-on-primary-container">
          {label}
        </Text>
        {onPress ? <Icon name="chevron_right" size={16} tone="on-primary-container" /> : null}
      </View>
      <Money text={formatINR(paise, { compact: true })} variant="title-md" className="text-on-primary-container" />
    </Tappable>
  );
}

/** The one number to check each morning: what is left, and what that means per day. */
export function HeroCard({
  leftPaise,
  incomePaise,
  spentPaise,
  investedPaise,
  pace,
  segments,
  onTotal,
  onSegment,
  children,
}: {
  leftPaise: number;
  incomePaise: number;
  spentPaise: number;
  investedPaise: number;
  pace: MonthPace;
  segments: Segment[];
  onTotal: (of: "left" | "spent" | "income" | "invested") => void;
  onSegment: (segment: Segment) => void;
  children?: ReactNode;
}) {
  const over = leftPaise < 0;
  const past = pace.daysLeft === 0;
  return (
    <View className="gap-4 overflow-hidden rounded-xl bg-primary-container p-5">
      <View className="flex-row items-start justify-between gap-3">
        <Tappable onPress={() => onTotal(incomePaise > 0 ? "left" : "spent")} className="flex-1">
          <Text variant="label-md" className="text-on-primary-container">
            {incomePaise === 0 ? (past ? "Spent in the month" : "Spent this month") : over ? "Spent more than income by" : past ? "Left at the end of the month" : "Left to spend this month"}
          </Text>
          <Money text={formatINR(incomePaise > 0 ? Math.abs(leftPaise) : spentPaise)} variant="display-lg-mobile" className="text-on-primary-container" />
          {pace.perDayPaise !== null ? (
            <Text variant="body-md" className="text-on-primary-container">
              About {formatINR(pace.perDayPaise)} a day for {pace.daysLeft} {pace.daysLeft === 1 ? "day" : "days"}
            </Text>
          ) : null}
        </Tappable>
        {pace.budgetUsedPct !== null ? <PaceRing pace={pace} /> : null}
      </View>
      {pace.budgetUsedPct !== null ? (
        <View className="flex-row flex-wrap gap-x-4 gap-y-1">
          <View className="flex-row items-center gap-2">
            <View className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: RING_BUDGET }} />
            <Text variant="body-sm" className="text-on-primary-container">
              Income spent {pace.budgetUsedPct}%
            </Text>
          </View>
          <View className="flex-row items-center gap-2">
            <View className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: RING_MONTH }} />
            <Text variant="body-sm" className="text-on-primary-container">
              Month gone {pace.monthGonePct}%
            </Text>
          </View>
        </View>
      ) : null}
      <View className="flex-row gap-2">
        <HeroStat label="Income" paise={incomePaise} onPress={() => onTotal("income")} />
        <HeroStat label="Spent" paise={spentPaise} onPress={() => onTotal("spent")} />
        <HeroStat label="Invested" paise={investedPaise} onPress={() => onTotal("invested")} />
      </View>
      {segments.length > 0 ? (
        <View className="rounded-md bg-surface-container-lowest p-3">
          <MoneyFlowBar segments={segments} onPick={onSegment} />
        </View>
      ) : null}
      {children}
    </View>
  );
}

export interface QuickAction {
  label: string;
  icon: IconName;
  tone: "primary" | "alert" | "warning";
  badge?: number;
  onPress: () => void;
}

const ACTION_TONE: Record<QuickAction["tone"], { bg: string; icon: "on-primary-container" | "on-secondary-container" | "on-warning-container" }> = {
  primary: { bg: "bg-primary-container", icon: "on-primary-container" },
  alert: { bg: "bg-secondary-container", icon: "on-secondary-container" },
  warning: { bg: "bg-warning-container", icon: "on-warning-container" },
};

/** Four round buttons so Home is a place to act, not only to read. */
export function QuickActions({ actions }: { actions: QuickAction[] }) {
  return (
    <View accessibilityRole="toolbar" className="flex-row justify-between">
      {actions.map((a) => {
        const t = ACTION_TONE[a.tone];
        return (
          <Pressable
            key={a.label}
            accessibilityRole="button"
            accessibilityHint={a.badge ? `${a.badge} waiting` : undefined}
            onPress={a.onPress}
            className="min-w-[72px] items-center gap-1.5 active:opacity-80"
          >
            <View className={`h-14 w-14 items-center justify-center rounded-lg ${t.bg}`}>
              <Icon name={a.icon} size={24} tone={t.icon} />
              {a.badge ? (
                <Text variant="label-sm" className="absolute -right-1 -top-1 min-w-[18px] rounded-full bg-secondary px-1 text-center text-on-secondary">
                  {a.badge > 99 ? "99+" : String(a.badge)}
                </Text>
              ) : null}
            </View>
            <Text variant="label-md" className="text-on-surface">
              {a.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export type InsightTone = "alert" | "warning" | "info";
const INSIGHT_TONE: Record<InsightTone, { bg: string; icon: "on-secondary-container" | "on-warning-container" | "on-primary-container" }> = {
  alert: { bg: "bg-secondary-container", icon: "on-secondary-container" },
  warning: { bg: "bg-warning-container", icon: "on-warning-container" },
  info: { bg: "bg-primary-container", icon: "on-primary-container" },
};

/** One thing the agent noticed, with its actions. Sits in a row that scrolls sideways. */
export function InsightCard({ icon, tone, title, text, amount, note, children }: { icon: IconName; tone: InsightTone; title: string; text?: string; amount?: string; note?: string; children?: ReactNode }) {
  const t = INSIGHT_TONE[tone];
  return (
    <View className="w-[272px] gap-2 rounded-lg bg-surface-container-lowest p-4">
      <View className="flex-row items-center justify-between">
        <View className={`h-9 w-9 items-center justify-center rounded-md ${t.bg}`}>
          <Icon name={icon} size={20} tone={t.icon} />
        </View>
        {amount ? <Money text={amount} variant="title-md" /> : null}
      </View>
      <Text variant="title-md">{title}</Text>
      {text ? (
        <Text variant="body-md" className="text-on-surface-variant">
          {text}
        </Text>
      ) : null}
      {note ? (
        <Text variant="body-sm" className="text-on-surface-variant">
          {note}
        </Text>
      ) : null}
      {children ? <View className="mt-auto flex-row flex-wrap gap-2 pt-1">{children}</View> : null}
    </View>
  );
}

/** A small pill button for an insight card. Solid for the main action, tonal for the other. */
/** `about` tells a screen reader which of several equal buttons this is. */
export function ChipButton({ label, onPress, solid, about, disabled }: { label: string; onPress: () => void; solid?: boolean; about?: string; disabled?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={about ? `${label}, ${about}` : undefined}
      disabled={disabled}
      onPress={onPress}
      className={`min-h-[44px] justify-center rounded-full px-4 active:opacity-80 ${solid ? "bg-primary" : "bg-surface-container-high"}`}
    >
      <Text variant="label-lg" className={solid ? "text-on-primary" : "text-primary"}>
        {label}
      </Text>
    </Pressable>
  );
}

export function InsightRow({ children }: { children: ReactNode }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="items-stretch gap-3 pr-4" className="-mr-4">
      {children}
    </ScrollView>
  );
}

const TILE_RING: ("primary" | "secondary" | "tertiary" | "warning")[] = ["primary", "secondary", "tertiary", "warning"];

/** The biggest categories as tiles: a ring for the share of spending and a chip for the change on last month. */
export function CategoryTiles({ items, onPick }: { items: CategorySpend[]; onPick: (key: string | null) => void }) {
  const { color } = useTheme();
  const total = items.reduce((a, c) => a + c.paise, 0);
  return (
    <View className="flex-row flex-wrap justify-between gap-y-3">
      {items.slice(0, 4).map((c, i) => {
        const share = percent(c.paise, total);
        const up = c.changePct !== null && c.changePct > 0;
        const chip = c.changePct === null ? null : c.changePct === 0 ? "same" : `${up ? "up" : "down"} ${Math.abs(c.changePct)}%`;
        const chipTone = c.changePct === 0 ? "bg-surface-container-high text-on-surface-variant" : up ? "bg-secondary-container text-on-secondary-container" : "bg-success-container text-on-success-container";
        return (
          <Pressable
            key={c.key ?? "none"}
            accessibilityRole="button"
            onPress={() => onPick(c.key)}
            className="w-[48.5%] gap-3 rounded-lg bg-surface-container-lowest p-4 active:opacity-90"
          >
            <View className="flex-row items-center justify-between">
              <View className="h-11 w-11 items-center justify-center">
                <Svg width={44} height={44} style={{ position: "absolute" }}>
                  <Ring size={44} stroke={6} pct={share} color={color(TILE_RING[i % TILE_RING.length]!)} track={color("surface-container-high")} />
                </Svg>
                <Text variant="label-sm" tabular className="text-on-surface-variant">
                  {share}%
                </Text>
              </View>
              {chip ? (
                <Text variant="label-sm" className={`rounded-full px-2 py-0.5 ${chipTone}`}>
                  {chip}
                </Text>
              ) : null}
            </View>
            <View>
              <Text variant="body-sm" numberOfLines={1} className="text-on-surface-variant">
                {c.name}
              </Text>
              <Money text={formatINR(c.paise, { compact: true })} variant="headline-md" />
              <Text variant="body-sm" className="text-on-surface-variant">
                {c.count} {c.count === 1 ? "payment" : "payments"}
              </Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Today and the next 6 days; a dot marks a day with a payment due. */
export function WeekStrip({ days }: { days: WeekDay[] }) {
  return (
    <View className="flex-row gap-1.5">
      {days.map((d) => (
        <View
          key={d.day}
          accessible
          accessibilityLabel={`${d.weekday} ${d.dayOfMonth}${d.isToday ? ", today" : ""}${d.dueCount > 0 ? `, ${d.dueCount} ${d.dueCount === 1 ? "payment" : "payments"} due` : ""}`}
          className={`flex-1 items-center gap-1 rounded-md py-2 ${d.isToday ? "bg-primary-container" : "bg-surface-container-lowest"}`}
        >
          <Text variant="label-sm" className={d.isToday ? "text-on-primary-container" : "text-on-surface-variant"}>
            {d.weekday}
          </Text>
          <Text variant="title-md" tabular className={d.isToday ? "text-on-primary-container" : "text-on-surface"}>
            {String(d.dayOfMonth)}
          </Text>
          <View className={`h-1.5 w-1.5 rounded-full ${d.dueCount > 0 ? (d.isToday ? "bg-on-primary-container" : "bg-warning") : "bg-transparent"}`} />
        </View>
      ))}
    </View>
  );
}

/** Share of income kept this month, as a bar, and how it moved since last month. */
export function SavingsCard({ savedPct, leftPaise, changePoints, previousMonth }: { savedPct: number; leftPaise: number; changePoints: number | null; previousMonth: string }) {
  return (
    <View className="gap-3 rounded-lg bg-success-container p-4">
      <View className="flex-row items-start justify-between gap-3">
        <View className="flex-1">
          <Text variant="title-lg" accessibilityRole="header" className="text-on-success-container">
            Saving {savedPct}% of income
          </Text>
          {changePoints !== null ? (
            <Text variant="body-sm" className="text-on-success-container">
              {changePoints === 0 ? `Same as ${previousMonth}` : `${changePoints > 0 ? "Up" : "Down"} ${Math.abs(changePoints)} ${Math.abs(changePoints) === 1 ? "point" : "points"} on ${previousMonth}`}
            </Text>
          ) : null}
        </View>
        <Money text={formatINR(leftPaise, { compact: true })} variant="headline-md" className="text-on-success-container" />
      </View>
      <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: savedPct }} accessibilityLabel={`${savedPct} percent of income saved`} className="h-2.5 rounded-full bg-surface-container-lowest">
        <View style={{ width: `${Math.min(100, Math.max(2, savedPct))}%` }} className="h-2.5 rounded-full bg-success" />
      </View>
    </View>
  );
}
