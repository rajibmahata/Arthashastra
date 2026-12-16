import { useState } from "react";
import { View } from "react-native";
import { dueCalendar, monthOf, recurringView, shiftMonth } from "@arthashastra/core/src/views/index";
import { Card, CommitmentRow, DueRow, EmptyState, RadarAlertCard, SegmentedToggle, StatTile, TabScreen, Text } from "../../components";
import type { IconName } from "../../components";
import { useView } from "../../lib/device";
import { formatINR } from "../../lib/format";
import { Pressable } from "react-native";
import { Icon } from "../../components";

const ROWS = [
  { id: "emis", label: "EMIs", icon: "real_estate_agent" },
  { id: "subscriptions", label: "Subscriptions", icon: "subscriptions" },
  { id: "bills", label: "Bills and utilities", icon: "bolt" },
  { id: "sips", label: "SIPs", icon: "savings" },
] as const satisfies readonly { id: string; label: string; icon: IconName }[];

export default function Recurring() {
  const [view, setView] = useState<"list" | "calendar">("list");
  const [month, setMonth] = useState<string | null>(null);
  const { data: r } = useView((db, now) => recurringView(db, now));
  const { data: cal } = useView((db, now) => dueCalendar(db, month ?? monthOf(new Date(now).toISOString())), [month]);
  return (
    <TabScreen title="Recurring radar">
      {r?.empty ? (
        <EmptyState icon="event_repeat" title="Nothing repeats yet" text="After three payments to the same place at a steady gap, Arthashastra spots the pattern and shows it here." />
      ) : r ? (
        <>
          <SegmentedToggle options={[{ id: "list", label: "List" }, { id: "calendar", label: "Calendar" }] as const} value={view} onChange={setView} />
          {view === "calendar" && cal ? (
            <Calendar cal={cal} onShift={(n) => setMonth(shiftMonth(cal.month, n))} />
          ) : null}
          <StatTile label="Fixed costs a month (excl. SIPs)" valuePaise={r.fixedCostsPaise} compact={false} />
          {r.radar.length > 0 ? (
            <View className="gap-2">
              <Text variant="title-lg" accessibilityRole="header">
                Radar alerts
              </Text>
              <RadarAlertCard alerts={r.radar} />
            </View>
          ) : null}
          <Text variant="title-lg" accessibilityRole="header">
            Monthly commitments
          </Text>
          <Card>
            {ROWS.map((row) => {
              const g = r.groups.find((x) => x.id === row.id);
              return g && g.count > 0 ? <CommitmentRow key={row.id} group={row.label} count={g.count} amountPaise={g.monthlyPaise} icon={row.icon} /> : null;
            })}
          </Card>
          <Text variant="title-lg" accessibilityRole="header">
            Coming up
          </Text>
          <Card>
            {r.upcoming.map((d) => (
              <DueRow key={d.id} name={d.name} sub={d.accountLast4 ? `xx${d.accountLast4}` : undefined} amountPaise={d.amountPaise} daysUntil={d.daysUntil} tone={d.daysUntil < 0 ? "bad" : "neutral"} />
            ))}
          </Card>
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
          <Icon name="arrow_back" />
        </Pressable>
        <Text variant="title-lg" accessibilityRole="header">
          {MONTHS[m - 1]} {y}
        </Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Next month" onPress={() => onShift(1)} className="h-11 w-11 items-center justify-center">
          <View style={{ transform: [{ rotate: "180deg" }] }}>
            <Icon name="arrow_back" />
          </View>
        </Pressable>
      </View>
      <Text variant="body-sm" className="text-on-surface-variant">
        {cal.count} payments, {formatINR(cal.totalPaise)} due this month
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
            <DueRow key={`${c!.day}-${it.id}`} name={it.name} sub={it.kind} whenText={`${c!.dayOfMonth} ${MONTHS[m - 1]}`} amountPaise={it.amountPaise} daysUntil={0} tone="neutral" />
          )),
        )}
      </Card>
    </View>
  );
}
