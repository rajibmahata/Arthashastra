import { useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { istDay } from "@arthashastra/core/src/agents/ledger";
import { dueCalendar, monthOf, recurringView, shiftMonth, type GroupId, type RecurringEntry } from "@arthashastra/core/src/views/index";
import { Card, DueRow, EmptyState, Hero, HeroStat, Icon, IconTile, InsightCard, InsightRow, Money, SecondaryButton, SectionHeader, SegmentedToggle, StatGridTile, TabScreen, Tappable, Text, WeekStrip } from "../../components";
import type { IconName, RingTone, TileTone } from "../../components";
import { useDevice, useView } from "../../lib/device";
import { formatINR, percent } from "../../lib/format";
import { weekAhead } from "../../lib/home";
import { amountWords, entryWords, GROUP_NAME, kindLook } from "../../lib/recurring";

const TILES = [
  { id: "emis", icon: "real_estate_agent", tone: "teal", ring: "primary" },
  { id: "bills", icon: "bolt", tone: "warning", ring: "warning" },
  { id: "people", icon: "person", tone: "teal", ring: "primary" },
  { id: "subscriptions", icon: "subscriptions", tone: "alert", ring: "secondary" },
  { id: "sips", icon: "savings", tone: "success", ring: "success" },
] as const satisfies readonly { id: GroupId; icon: IconName; tone: TileTone; ring: RingTone }[];
const ORDER: readonly GroupId[] = ["emis", "people", "bills", "subscriptions", "sips", "cards", "income"];
const WEEK = 6;

function EntryRow({ e, onPress }: { e: RecurringEntry; onPress: () => void }) {
  const late = !e.stopped && e.daysUntil !== null && e.daysUntil < 0;
  const words = e.stopped ? "Stopped" : entryWords(e);
  return (
    <Tappable onPress={onPress} label={`${e.name}, ${amountWords(e.amountPaise)}, ${words}`} className="min-h-[60px] flex-row items-center gap-3 py-2">
      <IconTile icon={kindLook(e.kind).icon} tone={late ? "alert" : e.stopped ? "neutral" : "teal"} />
      <View className="flex-1">
        <Text variant="title-md" numberOfLines={1}>
          {e.name}
        </Text>
        <Text variant="body-sm" className={late ? "text-error" : "text-on-surface-variant"}>
          {words}
        </Text>
      </View>
      {e.amountPaise > 0 ? (
        <Money text={formatINR(e.amountPaise)} />
      ) : (
        <Text variant="body-sm" className="text-on-surface-variant">
          {amountWords(0)}
        </Text>
      )}
    </Tappable>
  );
}

export default function Recurring() {
  const router = useRouter();
  const [view, setView] = useState<"list" | "calendar">("list");
  const [month, setMonth] = useState<string | null>(null);
  const device = useDevice();
  const { data: r } = useView((db, now) => recurringView(db, now));
  const week = weekAhead(istDay(new Date(device.now()).toISOString()), (r?.upcoming ?? []).map((d) => d.dueOn));
  const { data: cal } = useView((db, now) => dueCalendar(db, month ?? monthOf(new Date(now).toISOString())), [month]);
  const open = (id: string): void => router.push({ pathname: "/recurring-item", params: { id, from: "/recurring" } } as never);
  const add = <SecondaryButton icon="add" label="Add one yourself" onPress={() => router.push("/recurring-item?from=%2Frecurring" as never)} />;
  const group = (id: GroupId) => r?.groups.find((g) => g.id === id);
  const planned = (r?.fixedCostsPaise ?? 0) + (group("sips")?.monthlyPaise ?? 0);
  const soon = (r?.upcoming ?? []).filter((d) => d.daysUntil <= WEEK);
  return (
    <TabScreen title="Recurring radar">
      {r?.empty ? (
        <>
          <EmptyState icon="event_repeat" title="Nothing repeats yet" text="After three payments to the same place at a steady gap, Arthashastra spots the pattern and shows it here. You can also add rent, bills or an EMI yourself." />
          {add}
        </>
      ) : r ? (
        <>
          <Hero label="Fixed costs a month" value={formatINR(r.fixedCostsPaise, { compact: true })} sub="EMIs, bills, subscriptions, rent and family. SIPs and card bills are not counted">
            <View className="flex-row gap-2">
              <HeroStat label="Due this week" paise={r.weekPaise} />
              {r.overdue.length > 0 ? <HeroStat label="Not seen yet" paise={r.overduePaise} /> : <HeroStat label="SIPs a month" paise={group("sips")?.monthlyPaise ?? 0} />}
            </View>
          </Hero>
          <SegmentedToggle options={[{ id: "list", label: "List" }, { id: "calendar", label: "Calendar" }] as const} value={view} onChange={setView} />
          {view === "calendar" && cal ? (
            <Calendar cal={cal} onShift={(n) => setMonth(shiftMonth(cal.month, n))} onOpen={open} />
          ) : (
            <>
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
              {r.overdue.length > 0 ? (
                <View className="gap-2">
                  <SectionHeader title="Not seen yet" trailing={formatINR(r.overduePaise, { compact: true })} />
                  <Card>
                    {r.overdue.map((d) => (
                      <DueRow key={d.id} icon={kindLook(d.kind).icon} name={d.name} sub={d.accountLast4 ? `xx${d.accountLast4}` : undefined} amountPaise={d.amountPaise} daysUntil={d.daysUntil} tone="bad" onPress={() => open(d.id)} />
                    ))}
                  </Card>
                  <Text variant="body-sm" className="text-on-surface-variant">
                    The day has passed and the app has not seen the payment. If you paid it another way, open it and tap I paid this.
                  </Text>
                </View>
              ) : null}
              <SectionHeader title="Next 7 days" />
              <WeekStrip days={week} />
              <Card>
                {soon.length === 0 ? (
                  <Text variant="body-md" className="py-2 text-on-surface-variant">
                    Nothing is due in the next 7 days.
                  </Text>
                ) : null}
                {soon.map((d) => (
                  <DueRow key={d.id} icon={kindLook(d.kind).icon} name={d.name} sub={d.accountLast4 ? `xx${d.accountLast4}` : undefined} amountPaise={d.amountPaise} daysUntil={d.daysUntil} onPress={() => open(d.id)} />
                ))}
              </Card>
              <SectionHeader title="Monthly commitments" />
              <View className="flex-row flex-wrap justify-between gap-y-3">
                {TILES.map((t) => {
                  const g = group(t.id);
                  return g && g.count > 0 ? <StatGridTile key={t.id} icon={t.icon} tone={t.tone} pct={percent(g.monthlyPaise, planned)} ringTone={t.ring} value={formatINR(g.monthlyPaise, { compact: true })} label={`${GROUP_NAME[t.id]} · ${g.count}`} /> : null;
                })}
              </View>
              {ORDER.map((id) => {
                const mine = r.entries.filter((e) => e.group === id);
                if (mine.length === 0) return null;
                return (
                  <View key={id} className="gap-2">
                    <SectionHeader title={GROUP_NAME[id]} trailing={`${formatINR(group(id)?.monthlyPaise ?? 0, { compact: true })} a month`} />
                    <Card>
                      {mine.map((e) => (
                        <EntryRow key={e.id} e={e} onPress={() => open(e.id)} />
                      ))}
                    </Card>
                    {id === "cards" ? (
                      <Text variant="body-sm" className="text-on-surface-variant">
                        The usual size of the bill. It is not added to fixed costs, because the purchases on the card are already counted.
                      </Text>
                    ) : null}
                  </View>
                );
              })}
              {r.stopped.length > 0 ? (
                <View className="gap-2">
                  <SectionHeader title="Stopped by you" />
                  <Card>
                    {r.stopped.map((e) => (
                      <EntryRow key={e.id} e={e} onPress={() => open(e.id)} />
                    ))}
                  </Card>
                </View>
              ) : null}
              {add}
            </>
          )}
        </>
      ) : null}
    </TabScreen>
  );
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function Calendar({ cal, onShift, onOpen }: { cal: ReturnType<typeof dueCalendar>; onShift: (n: number) => void; onOpen: (id: string) => void }) {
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
            <DueRow key={`${c!.day}-${it.id}`} name={it.name} onPress={() => onOpen(it.id)} icon={kindLook(it.kind).icon} sub={kindLook(it.kind).label} whenText={`${c!.dayOfMonth} ${MONTHS[m - 1]}`} amountPaise={it.amountPaise} daysUntil={0} tone="neutral" />
          )),
        )}
      </Card>
    </View>
  );
}
