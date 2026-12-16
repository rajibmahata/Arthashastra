import { useState } from "react";
import { View } from "react-native";
import { recurringView } from "@arthashastra/core/src/views/index";
import { Card, CommitmentRow, DueRow, EmptyState, InfoBanner, RadarAlertCard, SegmentedToggle, StatTile, TabScreen, Text } from "../../components";
import type { IconName } from "../../components";
import { useView } from "../../lib/device";

const ROWS = [
  { id: "emis", label: "EMIs", icon: "real_estate_agent" },
  { id: "subscriptions", label: "Subscriptions", icon: "subscriptions" },
  { id: "bills", label: "Bills and utilities", icon: "bolt" },
  { id: "sips", label: "SIPs", icon: "savings" },
] as const satisfies readonly { id: string; label: string; icon: IconName }[];

export default function Recurring() {
  const [view, setView] = useState<"list" | "calendar">("list");
  const { data: r } = useView((db, now) => recurringView(db, now));
  return (
    <TabScreen title="Recurring radar">
      {r?.empty ? (
        <EmptyState icon="event_repeat" title="Nothing repeats yet" text="After three payments to the same place at a steady gap, Arthashastra spots the pattern and shows it here." />
      ) : r ? (
        <>
          <SegmentedToggle options={[{ id: "list", label: "List" }, { id: "calendar", label: "Calendar" }] as const} value={view} onChange={setView} />
          {view === "calendar" ? (
            <InfoBanner tone="info" text="The calendar view is coming soon. The list shows every due date." />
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
