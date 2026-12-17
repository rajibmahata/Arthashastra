import { useEffect, useRef } from "react";
import { Pressable, ScrollView, View } from "react-native";
import type { CategorySpend, DailySpend } from "@arthashastra/core/src/views/spend";
import { formatDay, formatINR } from "../lib/format";
import { Money, Text } from "./Text";

const BAR_AREA = 96;
const COLUMN = 44; // the smallest comfortable touch target

/** One bar for each day of the month. Tap a bar to see that day. Bars are in rupees of that day, tallest is the peak day. */
export function DailyBars({ data, onPick, selected }: { data: DailySpend; onPick: (day: string) => void; selected?: string | null }) {
  const peak = Math.max(1, ...data.days.map((d) => d.paise));
  const avgHeight = Math.round((Math.min(data.averagePaise, peak) / peak) * BAR_AREA);
  const scroller = useRef<{ scrollTo: (o: { x: number; animated: boolean }) => void } | null>(null);
  const focus = lastActive(data);
  useEffect(() => {
    // contentOffset only works on iOS: scroll so the latest day with spending is in view on Android too.
    const t = setTimeout(() => scroller.current?.scrollTo({ x: Math.max(0, focus * COLUMN - 150), animated: false }), 0);
    return () => clearTimeout(t);
  }, [focus, data.month]);
  return (
    <View>
      <ScrollView ref={(r) => { scroller.current = r as unknown as typeof scroller.current; }} horizontal showsHorizontalScrollIndicator={false}>
        <View style={{ height: BAR_AREA + 28 }}>
          <View className="flex-row items-end" style={{ height: BAR_AREA }}>
            {data.days.map((d) => {
              const h = d.paise === 0 ? 2 : Math.max(4, Math.round((d.paise / peak) * BAR_AREA));
              const on = selected === d.day;
              return (
                <Pressable
                  key={d.day}
                  accessibilityRole="button"
                  accessibilityLabel={`${formatDay(d.day)}, ${d.paise === 0 ? "nothing spent" : `${formatINR(d.paise)} spent`}`}
                  onPress={() => onPick(d.day)}
                  style={{ width: COLUMN, height: BAR_AREA }}
                  className="items-center justify-end"
                >
                  <View style={{ height: h, width: 14 }} className={`rounded-t-sm ${d.paise === 0 ? "bg-outline-variant" : on ? "bg-tertiary" : "bg-primary"}`} />
                </Pressable>
              );
            })}
          </View>
          {data.totalPaise > 0 ? <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, bottom: 28 + avgHeight, height: 1 }} className="bg-outline" /> : null}
          <View className="flex-row" style={{ height: 28 }}>
            {data.days.map((d) => (
              <View key={d.day} style={{ width: COLUMN }} className="items-center pt-1">
                <Text variant="label-sm" className="text-on-surface-variant">
                    {d.dayOfMonth}
                  </Text>
              </View>
            ))}
          </View>
        </View>
      </ScrollView>
      <View className="mt-2 flex-row items-center justify-between">
        <Text variant="body-sm" className="text-on-surface-variant">
          Line is your daily average
        </Text>
        <Money text={formatINR(data.averagePaise)} variant="label-lg" />
      </View>
    </View>
  );
}

function lastActive(data: DailySpend): number {
  for (let i = data.days.length - 1; i >= 0; i -= 1) if (data.days[i]!.paise > 0) return i;
  return 0;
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

/** Where the month went, biggest first, with the change from last month. */
export function CategoryBars({ items }: { items: CategorySpend[] }) {
  const max = Math.max(1, ...items.map((c) => c.paise));
  return (
    <View className="gap-3">
      {items.slice(0, 8).map((c) => (
        <View key={c.key ?? "none"} accessible accessibilityLabel={`${c.name}, ${formatINR(c.paise)}, ${c.count} payments${c.changePct === null ? "" : `, ${c.changePct >= 0 ? "up" : "down"} ${Math.abs(c.changePct)} percent on last month`}`}>
          <View className="flex-row items-center justify-between">
            <Text variant="body-md" className="flex-1 pr-2">
              {c.name}
            </Text>
            <Money text={formatINR(c.paise)} variant="title-md" />
          </View>
          <View className="mt-1 h-2 rounded-full bg-surface-container-high">
            <View style={{ width: `${Math.max(2, Math.round((c.paise / max) * 100))}%` }} className="h-2 rounded-full bg-primary" />
          </View>
          <Text variant="body-sm" className="mt-1 text-on-surface-variant">
            {c.count} {c.count === 1 ? "payment" : "payments"}
            {c.changePct === null ? "" : ` · ${c.changePct >= 0 ? "up" : "down"} ${Math.abs(c.changePct)}% on last month`}
          </Text>
        </View>
      ))}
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
