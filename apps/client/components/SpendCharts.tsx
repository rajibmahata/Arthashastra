import { Pressable, ScrollView, View } from "react-native";
import type { CategorySpend, DailySpend } from "@arthashastra/core/src/views/spend";
import { formatDay, formatINR } from "../lib/format";
import { Money, Text } from "./Text";

const BAR_AREA = 96;
const COLUMN = 22;

/** One bar for each day of the month. Tap a bar to see that day. Bars are in rupees of that day, tallest is the peak day. */
export function DailyBars({ data, onPick, selected }: { data: DailySpend; onPick: (day: string) => void; selected?: string | null }) {
  const peak = Math.max(1, ...data.days.map((d) => d.paise));
  const avgHeight = Math.round((Math.min(data.averagePaise, peak) / peak) * BAR_AREA);
  return (
    <View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentOffset={{ x: Math.max(0, (data.days.filter((d) => d.paise > 0).length ? lastActive(data) : 0) * COLUMN - 220), y: 0 }}>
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
                  <View style={{ height: h, width: 10 }} className={`rounded-t-sm ${d.paise === 0 ? "bg-outline-variant" : on ? "bg-tertiary" : "bg-primary"}`} />
                </Pressable>
              );
            })}
          </View>
          {data.totalPaise > 0 ? <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, bottom: 28 + avgHeight, height: 1 }} className="bg-outline" /> : null}
          <View className="flex-row" style={{ height: 28 }}>
            {data.days.map((d) => (
              <View key={d.day} style={{ width: COLUMN }} className="items-center pt-1">
                {d.dayOfMonth === 1 || d.dayOfMonth % 5 === 0 ? (
                  <Text variant="label-sm" className="text-on-surface-variant">
                    {d.dayOfMonth}
                  </Text>
                ) : null}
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
  const top = [...data.days].filter((d) => d.paise > 0).sort((a, b) => b.paise - a.paise).slice(0, 3);
  if (top.length === 0) return null;
  return (
    <View className="mt-3">
      <Text variant="label-md" className="text-on-surface-variant">
        Biggest days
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
