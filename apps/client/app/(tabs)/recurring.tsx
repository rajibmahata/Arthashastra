import { useState } from "react";
import { View } from "react-native";
import { dueCalendar, monthOf, recurringView, shiftMonth } from "@arthashastra/core/src/views/index";
import { Card, DueRow, EmptyState, Hero, HeroStat, InsightCard, InsightRow, SectionHeader, SegmentedToggle, StatGridTile, TabScreen, WeekStrip } from "../../components";
import { useDevice } from "../../lib/device";
import { Text } from "../../components";
import { weekAhead } from "../../lib/home";
import { istDay } from "@arthashastra/core/src/agents/ledger";
import type { IconName, RingTone, TileTone } from "../../components";
import { useView } from "../../lib/device";
import { formatINR, percent } from "../../lib/format";
import { Pressable } from "react-native";
import { Icon } from "../../components";

const ROWS = [
  { id: "emis", label: "EMIs", icon: "real_estate_agent", tone: "teal", ring: "primary" },
  { id: "bills", label: "Bills and utilities", icon: "bolt", tone: "warning", ring: "warning" },
  { id: "subscriptions", label: "Subscriptions", icon: "subscriptions", tone: "alert", ring: "secondary" },
  { id: "sips", label: "SIPs", icon: "savings", tone: "success", ring: "success" },
] as const satisfies readonly { id: string; label: string; icon: IconName; tone: TileTone; ring: RingTone }[];

/** What a repeating payment is, in words and as an icon. */
const KIND: Record<string, { label: string; icon: IconName }> = {
  emi: { label: "EMI", icon: "real_estate_agent" },
  subscription: { label: "Subscription", icon: "subscriptions" },
  bill: { label: "Bill", icon: "bolt" },
  sip: { label: "SIP", icon: "savings" },
};

export default function Recurring() {
  const [view, setView] = useState<"list" | "calendar">("list");
  const [month, setMonth] = useState<string | null>(null);
  const device = useDevice();
  const { data: r } = useView((db, now) => recurringView(db, now));
  const week = weekAhead(istDay(new Date(device.now()).toISOString()), (r?.upcoming ?? []).map((d) => d.dueOn));
  const { data: cal } = useView((db, now) => dueCalendar(db, month ?? monthOf(new Date(now).toISOString())), [month]);
  return (
    <TabScreen title="Recurring radar">
      {r?.empty ? (
        <EmptyState icon="event_repeat" title="Nothing repeats yet" text="After three payments to the same place at a steady gap, Arthashastra spots the pattern and shows it here." />
      ) : r ? (
        <>
          <Hero label="Fixed costs a month" value={formatINR(r.fixedCostsPaise, { compact: true })} sub="EMIs, bills and subscriptions. SIPs are not counted">
            <View className="flex-row gap-2">
              <HeroStat label="Due this week" paise={r.upcoming.filter((d) => d.daysUntil <= 6).reduce((a, d) => a + d.amountPaise, 0)} />
              <HeroStat label="SIPs a month" paise={r.groups.find((g) => g.id === "sips")?.monthlyPaise ?? 0} />
            </View>
          </Hero>
          <SegmentedToggle options={[{ id: "list", label: "List" }, { id: "calendar", label: "Calendar" }] as const} value={view} onChange={setView} />
          {view === "calendar" && cal ? (
            <Calendar cal={cal} onShift={(n) => setMonth(shiftMonth(cal.month, n))} />
          ) : (
            <>
              <WeekStrip days={week} />
              {r.radar.length > 0 ? (
                <View className="gap-3">
                  <SectionHeader title="Radar alerts" trailing={`${r.radar.length} ${r.radar.length === 1 ? "alert" : "alerts"}`} />
                  <InsightRow>
                    {r.radar.map((a) => (
                      <InsightCard key={a.id} icon="event_repeat" tone="alert" title={a.title} text={a.text} />
                    ))}
                  </InsightRow>
                </View>
              ) : null}
              <SectionHeader title="Monthly commitments" />
              <View className="flex-row flex-wrap justify-between gap-y-3">
                {ROWS.map((row) => {
                  const g = r.groups.find((x) => x.id === row.id);
                  const all = r.fixedCostsPaise + (r.groups.find((x) => x.id === "sips")?.monthlyPaise ?? 0);
                  return g && g.count > 0 ? <StatGridTile key={row.id} icon={row.icon} tone={row.tone} pct={percent(g.monthlyPaise, all)} ringTone={row.ring} value={formatINR(g.monthlyPaise, { compact: true })} label={`${row.label} · ${g.count}`} /> : null;
                })}
              </View>
              <SectionHeader title="Coming up" />
              <Card>
                {r.upcoming.length === 0 ? (
                  <Text variant="body-md" className="py-2 text-on-surface-variant">
                    Nothing due in the next 2 months.
                  </Text>
                ) : null}
                {r.upcoming.map((d) => (
                  <DueRow key={d.id} icon={KIND[d.kind]?.icon} name={d.name} sub={d.accountLast4 ? `xx${d.accountLast4}` : undefined} amountPaise={d.amountPaise} daysUntil={d.daysUntil} tone={d.daysUntil < 0 ? "bad" : "neutral"} />
                ))}
              </Card>
            </>
          )}
        </>
      ) : null}
    </TabScreen>
  );
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function Calendar({ cal, onShift }: { cal: ReturnType<typeof dueCalendar>; onShift: (n: number) => void }) {
  const [y, m] = cal.month.split("-").map(Number) as [number, number];
  const due = cal.weeks.flat().filter((c) => c && c.items.length > 0);
  return (
    <View className="gap-3">
      <View className="flex-row items-center justify-between">
        <Pressable accessibilityRole="button" accessibilityLabel="Previous month" onPress={() => onShift(-1)} className="h-11 w-11 items-center justify-center">
          <Icon name="chevron_left" />
        </Pressable>
        <Text variant="title-lg" accessibilityRole="header">
          {MONTHS[m - 1]} {y}
        </Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Next month" onPress={() => onShift(1)} className="h-11 w-11 items-center justify-center">
          <Icon name="chevron_right" />
        </Pressable>
      </View>
      <Text variant="body-sm" className="text-on-surface-variant">
        {cal.count} {cal.count === 1 ? "payment" : "payments"}, {formatINR(cal.totalPaise)} due in {MONTHS[m - 1]}
      </Text>
      <Card>
        <View className="flex-row">
          {DAYS.map((d) => (
            <Text key={d} variant="label-sm" className="flex-1 text-center text-on-surface-variant">
              {d}
            </Text>
          ))}
        </View>
        {cal.weeks.map((w, i) => (
          <View key={i} className="flex-row">
            {w.map((c, j) => (
              <View key={j} className="min-h-[44px] flex-1 items-center py-1">
                {c ? (
                  <>
                    <Text variant="body-sm" className={c.items.length > 0 ? "font-bold text-primary" : "text-on-surface-variant"}>
                      {c.dayOfMonth}
                    </Text>
                    {c.items.length > 0 ? <View className="mt-1 h-1.5 w-1.5 rounded-full bg-primary" /> : null}
                  </>
                ) : null}
              </View>
            ))}
          </View>
        ))}
      </Card>
      <Card>
        {due.length === 0 ? <Text variant="body-md">Nothing is due this month.</Text> : null}
        {due.flatMap((c) =>
          c!.items.map((it) => (
            <DueRow key={`${c!.day}-${it.id}`} name={it.name} icon={KIND[it.kind]?.icon} sub={KIND[it.kind]?.label} whenText={`${c!.dayOfMonth} ${MONTHS[m - 1]}`} amountPaise={it.amountPaise} daysUntil={0} tone="neutral" />
          )),
        )}
      </Card>
    </View>
  );
}
