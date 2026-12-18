import { useState } from "react";
import { Pressable, View } from "react-native";
import type { CategorySpend, DailySpend } from "@arthashastra/core/src/views/spend";
import { formatDay, formatINR, percent } from "../lib/format";
import { Money, Text } from "./Text";

const BAR_AREA = 132;
const weekday = (day: string): number => new Date(`${day}T00:00:00Z`).getUTCDay();

/**
 * One bar for each day of the month. Tap a bar to see that day's payments.
 * The tallest bar is the peak day. Above a bar: what that day cost (for the big days and the one you picked).
 * A day with a payment always has a bar you can see and tap, however small the amount.
 */
export function DailyBars({ data, onPick, selected }: { data: DailySpend; onPick: (day: string) => void; selected?: string | null }) {
  const peak = Math.max(1, ...data.days.map((d) => d.paise));
  const avgHeight = Math.round((Math.min(data.averagePaise, peak) / peak) * BAR_AREA);
  const picked = data.days.find((d) => d.day === selected) ?? null;
  return (
    <View>
      <View className="mb-3 flex-row items-end justify-between">
        <View>
          <Text variant="label-md" className="text-on-surface-variant">
            Spent this month
          </Text>
          <Money text={formatINR(data.totalPaise, { compact: true })} variant="headline-md" />
        </View>
        <View className="items-end">
          <Text variant="label-md" className="text-on-surface-variant">
            Average a day
          </Text>
          <Money text={formatINR(data.averagePaise, { compact: true })} variant="title-md" />
        </View>
      </View>
      <View style={{ height: BAR_AREA + 40 }}>
        <View className="flex-row items-end" style={{ height: BAR_AREA }}>
          {data.days.map((d) => {
            const h = d.paise === 0 ? 3 : Math.max(8, Math.round((d.paise / peak) * BAR_AREA));
            const on = selected === d.day;
            return (
              <Pressable
                key={d.day}
                accessibilityRole="button"
                accessibilityLabel={`${formatDay(d.day)}, ${d.paise === 0 ? "nothing spent" : `${formatINR(d.paise)} spent, ${d.count} ${d.count === 1 ? "payment" : "payments"}`}`}
                onPress={() => onPick(d.day)}
                style={{ flex: 1, height: BAR_AREA }}
                className="items-center justify-end"
              >
                <View style={{ height: h, width: "70%" }} className={`rounded-t-sm ${d.paise === 0 ? "bg-outline-variant" : on ? "bg-tertiary" : "bg-primary"}`} />
              </Pressable>
            );
          })}
        </View>
        {data.totalPaise > 0 ? <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, bottom: 40 + avgHeight, height: 1 }} className="bg-outline" /> : null}
        <View className="flex-row" style={{ height: 40 }}>
          {data.days.map((d) => {
            const wd = weekday(d.day);
            const label = d.dayOfMonth === 1 || d.dayOfMonth % 5 === 0 || selected === d.day;
            return (
              <View key={d.day} style={{ flex: 1 }} className="items-center pt-1">
                <Text variant="label-sm" style={{ width: 28, textAlign: "center", flexShrink: 0 }} className={selected === d.day ? "text-tertiary" : wd === 0 || wd === 6 ? "text-secondary" : "text-on-surface-variant"}>
                  {label ? d.dayOfMonth : ""}
                </Text>
              </View>
            );
          })}
        </View>
      </View>
      <View className="mt-2 flex-row items-center justify-between">
        <Text variant="body-sm" className="text-on-surface-variant">
          The line is your daily average
        </Text>
        {data.peakDay ? (
          <Text variant="body-sm" className="text-on-surface-variant">
            Biggest day: {formatDay(data.peakDay)}
          </Text>
        ) : null}
      </View>
      {picked ? (
        <Pressable accessibilityRole="button" onPress={() => onPick(picked.day)} className="mt-3 min-h-[48px] flex-row items-center justify-between rounded-md bg-surface-container-low px-4 py-2">
          <View>
            <Text variant="title-md">{formatDay(picked.day)}</Text>
            <Text variant="body-sm" className="text-on-surface-variant">
              {picked.count} {picked.count === 1 ? "payment" : "payments"}. Tap for the list
            </Text>
          </View>
          <Money text={formatINR(picked.paise)} variant="title-lg" />
        </Pressable>
      ) : null}
    </View>
  );
}

/** Biggest days as plain rows: easy to tap and easy for a screen reader. */
export function BiggestDays({ data, onPick }: { data: DailySpend; onPick: (day: string) => void }) {
  const top = [...data.days].filter((d) => d.paise > 0).sort((a, b) => b.paise - a.paise).slice(0, 5);
  if (top.length === 0) return null;
  return (
    <View className="mt-3">
      <Text variant="label-md" className="text-on-surface-variant">
        Biggest days (or tap a bar)
      </Text>
      {top.map((d) => (
        <Pressable key={d.day} accessibilityRole="button" onPress={() => onPick(d.day)} className="min-h-[44px] flex-row items-center justify-between">
          <Text variant="body-md">
            {formatDay(d.day)} · {d.count} {d.count === 1 ? "payment" : "payments"}
          </Text>
          <Money text={formatINR(d.paise)} variant="title-md" />
        </Pressable>
      ))}
    </View>
  );
}

/** Where the month went, biggest first, with its share and the change from last month. Every row opens its payments.
 * Nothing is left out: the first 6 show, and Show all opens the rest, down to the smallest. */
export function CategoryBars({ items, onPick }: { items: CategorySpend[]; onPick?: (key: string | null) => void }) {
  const [all, setAll] = useState(false);
  const max = Math.max(1, ...items.map((c) => c.paise));
  const total = items.reduce((sum, c) => sum + c.paise, 0);
  const shown = all ? items : items.slice(0, 6);
  return (
    <View className="gap-1">
      {shown.map((c) => (
        <Pressable
          key={c.key ?? "none"}
          accessibilityRole="button"
          onPress={() => onPick?.(c.key)}
          className="min-h-[56px] justify-center py-1"
        >
          <View className="flex-row items-center justify-between">
            <Text variant="body-md" className="flex-1 pr-2 text-on-surface">
              {c.name}
            </Text>
            <Money text={formatINR(c.paise, { compact: true })} variant="title-md" />
          </View>
          <View className="mt-1 h-2 rounded-full bg-surface-container-high">
            <View style={{ width: `${Math.max(3, Math.round((c.paise / max) * 100))}%` }} className="h-2 rounded-full bg-primary" />
          </View>
          <Text variant="body-sm" className="mt-1 text-on-surface-variant">
            {percent(c.paise, total)}% of spending · {c.count} {c.count === 1 ? "payment" : "payments"}
            {c.changePct === null ? "" : ` · ${c.changePct >= 0 ? "up" : "down"} ${Math.abs(c.changePct)}% on last month`}
          </Text>
        </Pressable>
      ))}
      {items.length > 6 ? (
        <Pressable accessibilityRole="button" onPress={() => setAll((v) => !v)} className="min-h-[44px] justify-center">
          <Text variant="label-lg" className="text-primary">
            {all ? "Show fewer" : `Show all ${items.length} categories`}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export interface SplitPart {
  label: string;
  pct: number;
  tone: "bg-primary" | "bg-warning" | "bg-tertiary" | "bg-success" | "bg-secondary" | "bg-outline";
}

/** Needs, wants, investing and what is left, as shares of income. */
export function NeedsWantsBar({ parts }: { parts: SplitPart[] }) {
  const shown = parts.filter((p) => p.pct > 0);
  return (
    <View>
      <View accessibilityRole="image" accessibilityLabel={parts.map((p) => `${p.label} ${p.pct} percent`).join(", ")} className="h-3 flex-row overflow-hidden rounded-full bg-surface-container-high">
        {shown.map((p) => (
          <View key={p.label} style={{ flex: p.pct }} className={p.tone} />
        ))}
      </View>
      <View className="mt-3 flex-row flex-wrap gap-x-4 gap-y-2">
        {parts.map((p) => (
          <View key={p.label} className="flex-row items-center gap-2">
            <View className={`h-2 w-2 rounded-full ${p.tone}`} />
            <Text variant="body-sm" className="text-on-surface-variant">
              {p.label} {p.pct}%
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

/** How much of the monthly limit for wants is used. Over the limit shows the warning colour and the words. */
export function TargetBar({ usedPct }: { usedPct: number }) {
  const over = usedPct > 100;
  return (
    <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.min(100, usedPct) }} accessibilityLabel={`${usedPct} percent of your limit for wants used`} className="h-2 rounded-full bg-surface-container-high">
      <View style={{ width: `${Math.min(100, Math.max(2, usedPct))}%` }} className={`h-2 rounded-full ${over ? "bg-error" : usedPct >= 80 ? "bg-warning" : "bg-success"}`} />
    </View>
  );
}
