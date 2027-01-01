import { useState } from "react";
import { Pressable, View } from "react-native";
import type { CategorySpend, DailySpend } from "@arthashastra/core/src/views/spend";
import Svg, { Circle, G, Line, Path, Rect, Text as SvgText } from "react-native-svg";
import { fontName } from "../design/tokens";
import { useTheme } from "../design/theme";
import { axisINR, barPath, niceTicks } from "../lib/chart";
import type { TrendMonth } from "@arthashastra/core/src/insights/details";
import { formatDay, formatINR, formatMonth, monthOnly, percent } from "../lib/format";
import { Money, Text } from "./Text";

const PLOT = 150; // bar area height
const TOP = 26; // room above the tallest bar for its amount
const AXIS = 22; // day numbers under the baseline
const GUTTER = 40; // money labels on the left
const HEIGHT = TOP + PLOT + AXIS;
const FONT = fontName("Instrument Sans", 600);

/**
 * Daily spend as a bar chart drawn with SVG: one rounded bar for each day, round gridlines with short money labels,
 * a dashed line for the daily average, and the amount over the biggest day (or the day you picked).
 * Tap a bar to see that day's payments; the other bars step back so the picked one stands out.
 * A day with a payment always has a bar you can see and tap, however small the amount.
 * Days still to come this month are left empty; days gone with nothing spent show a small dot.
 */
export function DailyBars({ data, onPick, selected, today }: { data: DailySpend; onPick: (day: string) => void; selected?: string | null; today?: string }) {
  const { color } = useTheme();
  const [width, setWidth] = useState(0);
  const peakPaise = Math.max(0, ...data.days.map((d) => d.paise));
  const ticks = niceTicks(peakPaise);
  const top = ticks[ticks.length - 1] ?? 1;
  const picked = data.days.find((d) => d.day === selected) ?? null;
  const plotW = Math.max(0, width - GUTTER);
  const col = data.days.length > 0 ? plotW / data.days.length : 0;
  const barW = Math.max(3, Math.min(16, col * 0.7));
  const base = TOP + PLOT;
  const y = (paise: number): number => base - (paise / top) * PLOT;
  const barH = (paise: number): number => (paise === 0 ? 0 : Math.max(4, (paise / top) * PLOT));
  const cx = (i: number): number => GUTTER + col * i + col / 2;
  const callout = picked && picked.paise > 0 ? picked : data.peakDay ? (data.days.find((d) => d.day === data.peakDay) ?? null) : null;
  const calloutIndex = callout ? data.days.indexOf(callout) : -1;
  const avgY = y(Math.min(data.averagePaise, top));
  return (
    <View>
      <View className="mb-4 flex-row items-end justify-between">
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
      <View style={{ height: HEIGHT }} onLayout={(e) => setWidth(Math.round(e.nativeEvent.layout.width))}>
        {width > 0 ? (
          <Svg width={width} height={HEIGHT} accessible={false} importantForAccessibility="no-hide-descendants">
            {ticks.map((t) => (
              <G key={t}>
                <Line x1={GUTTER} x2={width} y1={y(t)} y2={y(t)} stroke={color("outline-variant")} strokeWidth={1} strokeOpacity={t === 0 ? 1 : 0.5} />
                <SvgText x={GUTTER - 8} y={y(t) + 4} fontSize={11} fontFamily={FONT} fill={color("on-surface-variant")} textAnchor="end">
                  {axisINR(t)}
                </SvgText>
              </G>
            ))}
            {data.days.map((d, i) => {
              const future = today !== undefined && d.day > today;
              if (d.paise === 0) {
                return future ? null : <Circle key={d.day} cx={cx(i)} cy={base - 3} r={1.5} fill={color("outline-variant")} />;
              }
              const on = selected === d.day;
              const dim = picked !== null && !on;
              return (
                <Path
                  key={d.day}
                  d={barPath(cx(i) - barW / 2, base, barW, barH(d.paise), 4)}
                  fill={on ? color("secondary") : color("primary")}
                  fillOpacity={dim ? 0.3 : on || d.day === data.peakDay ? 1 : 0.8}
                />
              );
            })}
            {data.totalPaise > 0 ? (
              <G>
                <Line x1={GUTTER} x2={width} y1={avgY} y2={avgY} stroke={color("on-surface")} strokeOpacity={0.7} strokeWidth={1.5} strokeDasharray="4 4" />
                <Rect x={width - 64} y={avgY - 18} width={64} height={15} rx={4} fill={color("surface-container-lowest")} fillOpacity={0.9} />
                <SvgText x={width - 2} y={avgY - 7} fontSize={11} fontFamily={FONT} fill={color("on-surface")} textAnchor="end">
                  {`Avg ${axisINR(data.averagePaise)}`}
                </SvgText>
              </G>
            ) : null}
            {callout && calloutIndex >= 0 ? (
              <SvgText
                x={Math.min(width - 30, Math.max(GUTTER + 30, cx(calloutIndex)))}
                y={base - barH(callout.paise) - 8}
                fontSize={12}
                fontFamily={FONT}
                fill={callout.day === selected ? color("secondary") : color("on-surface")}
                textAnchor="middle"
              >
                {formatINR(callout.paise, { compact: true })}
              </SvgText>
            ) : null}
            {data.days.map((d, i) => {
              const show = d.dayOfMonth === 1 || d.dayOfMonth % 5 === 0 || selected === d.day || d.day === today;
              if (!show) return null;
              // Keep a neighbour from crowding the picked day or today
              const crowded = selected !== d.day && d.day !== today && data.days.some((o) => (o.day === selected || o.day === today) && Math.abs(o.dayOfMonth - d.dayOfMonth) <= 1);
              if (crowded) return null;
              const strong = selected === d.day;
              return (
                <SvgText key={d.day} x={Math.min(width - 8, cx(i))} y={base + 16} fontSize={11} fontFamily={FONT} textAnchor="middle" fill={strong ? color("secondary") : d.day === today ? color("on-surface") : color("on-surface-variant")}>
                  {d.day === today && !strong ? "Today" : String(d.dayOfMonth)}
                </SvgText>
              );
            })}
          </Svg>
        ) : null}
        <View style={{ position: "absolute", left: GUTTER, right: 0, top: 0, height: HEIGHT }} className="flex-row">
          {data.days.map((d) => (
            <Pressable
              key={d.day}
              accessibilityRole="button"
              accessibilityState={{ selected: selected === d.day }}
              accessibilityLabel={`${formatDay(d.day)}, ${d.paise === 0 ? "nothing spent" : `${formatINR(d.paise)} spent, ${d.count} ${d.count === 1 ? "payment" : "payments"}`}`}
              onPress={() => onPick(d.day)}
              style={{ flex: 1, height: HEIGHT }}
            />
          ))}
        </View>
      </View>
      <View className="mt-3 flex-row flex-wrap items-center justify-between gap-y-1">
        <View className="flex-row items-center gap-2">
          <Svg width={18} height={4} accessible={false}>
            <Line x1={0} x2={18} y1={2} y2={2} stroke={color("on-surface")} strokeOpacity={0.7} strokeWidth={1.5} strokeDasharray="4 3" />
          </Svg>
          <Text variant="body-sm" className="text-on-surface-variant">
            Daily average
          </Text>
        </View>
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
              {picked.count === 0 ? "Nothing spent" : `${picked.count} ${picked.count === 1 ? "payment" : "payments"}. Tap for the list`}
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
            {c.changePct === null ? "" : c.changePct === 0 ? " · same as last month" : ` · ${c.changePct > 0 ? "up" : "down"} ${Math.abs(c.changePct)}% on last month`}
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

const TREND_PLOT = 120;
const TREND_TOP = 8;
const TREND_HEIGHT = TREND_TOP + TREND_PLOT + AXIS;

/** Income beside spending for each month. Tap a month to open it. */
export function MonthBars({ months, selected, onPick }: { months: TrendMonth[]; selected: string; onPick: (month: string) => void }) {
  const { color } = useTheme();
  const [width, setWidth] = useState(0);
  const ticks = niceTicks(Math.max(0, ...months.flatMap((m) => [m.incomePaise, m.spentPaise])));
  const top = ticks[ticks.length - 1] || 1;
  const col = Math.max(0, width - GUTTER) / Math.max(1, months.length);
  const barW = Math.max(4, Math.min(20, col * 0.3));
  const base = TREND_TOP + TREND_PLOT;
  const tall = (paise: number): number => (paise === 0 ? 0 : Math.max(3, (paise / top) * TREND_PLOT));
  const key = (tone: string, label: string) => (
    <View className="flex-row items-center gap-2">
      <View className={`h-2.5 w-2.5 rounded-sm ${tone}`} />
      <Text variant="body-sm" className="text-on-surface-variant">
        {label}
      </Text>
    </View>
  );
  return (
    <View className="gap-3">
      <View className="flex-row gap-4">
        {key("bg-primary", "Income")}
        {key("bg-secondary", "Spent")}
      </View>
      <View style={{ height: TREND_HEIGHT }} onLayout={(e) => setWidth(Math.round(e.nativeEvent.layout.width))}>
        {width > 0 ? (
          <Svg width={width} height={TREND_HEIGHT} accessible={false} importantForAccessibility="no-hide-descendants">
            {ticks.map((t) => {
              const y = base - (t / top) * TREND_PLOT;
              return (
                <G key={t}>
                  <Line x1={GUTTER} x2={width} y1={y} y2={y} stroke={color("outline-variant")} strokeWidth={1} strokeOpacity={t === 0 ? 1 : 0.5} />
                  <SvgText x={GUTTER - 8} y={y + 4} fontSize={11} fontFamily={FONT} fill={color("on-surface-variant")} textAnchor="end">
                    {axisINR(t)}
                  </SvgText>
                </G>
              );
            })}
            {months.map((m, i) => {
              const mid = GUTTER + col * i + col / 2;
              const on = m.month === selected;
              return (
                <G key={m.month}>
                  <Path d={barPath(mid - barW - 1, base, barW, tall(m.incomePaise), 4)} fill={color("primary")} fillOpacity={on ? 1 : 0.55} />
                  <Path d={barPath(mid + 1, base, barW, tall(m.spentPaise), 4)} fill={color("secondary")} fillOpacity={on ? 1 : 0.55} />
                  <SvgText x={mid} y={base + 16} fontSize={11} fontFamily={FONT} textAnchor="middle" fill={on ? color("on-surface") : color("on-surface-variant")}>
                    {monthOnly(m.month).slice(0, 3)}
                  </SvgText>
                </G>
              );
            })}
          </Svg>
        ) : null}
        <View style={{ position: "absolute", left: GUTTER, right: 0, top: 0, height: TREND_HEIGHT }} className="flex-row">
          {months.map((m) => (
            <Pressable
              key={m.month}
              accessibilityRole="button"
              accessibilityState={{ selected: m.month === selected }}
              accessibilityLabel={`${formatMonth(m.month)}, income ${formatINR(m.incomePaise)}, spent ${formatINR(m.spentPaise)}`}
              onPress={() => onPick(m.month)}
              style={{ flex: 1, height: TREND_HEIGHT }}
            />
          ))}
        </View>
      </View>
    </View>
  );
}
