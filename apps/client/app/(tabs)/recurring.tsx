import { useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { istDay } from "@arthashastra/core/src/agents/ledger";
import { setSide } from "@arthashastra/core/src/agents/set-purpose";
import { dueCalendar, monthOf, recurringView, shiftMonth } from "@arthashastra/core/src/views/index";
import { Card, DueRow, EmptyState, EntryRow, Icon, InsightCard, InsightRow, RecurringHero, SecondaryButton, SectionHeader, SegmentedToggle, ShopRow, SideSection, TabScreen, Text, UnsortedCard, WeekStrip } from "../../components";
import { useDevice, useView } from "../../lib/device";
import { formatINR } from "../../lib/format";
import { weekAhead } from "../../lib/home";
import { kindLook } from "../../lib/recurring";

const WEEK = 6;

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
  const unsorted = (r?.entries ?? []).filter((e) => e.list === "unsorted");
  const cards = (r?.entries ?? []).filter((e) => e.list === "card");
  const income = (r?.entries ?? []).filter((e) => e.list === "income");
  const soon = (r?.upcoming ?? []).filter((d) => d.daysUntil <= WEEK);
  return (
    <TabScreen title="Recurring">
      {r?.empty ? (
        <>
          <EmptyState icon="event_repeat" title="Nothing repeats yet" text="After three payments to the same place at a steady gap, Arthashastra spots the pattern and shows it here. You can also add rent, bills or an EMI yourself." />
          {add}
        </>
      ) : r ? (
        <>
          <RecurringHero expensesPaise={r.expenses.monthlyPaise} investmentsPaise={r.investments.monthlyPaise} />
          <SegmentedToggle options={[{ id: "list", label: "List" }, { id: "calendar", label: "Calendar" }] as const} value={view} onChange={setView} />
          {view === "calendar" && cal ? (
            <Calendar cal={cal} onShift={(n) => setMonth(shiftMonth(cal.month, n))} onOpen={open} />
          ) : (
            <>
              <SideSection
                side="expense"
                section={r.expenses}
                empty="Nothing repeats here yet."
                note={r.fixedCostsPaise < r.expenses.monthlyPaise && r.fixedCostsPaise > 0 ? `${formatINR(r.fixedCostsPaise)} of this has a due date. Shops are your average of the last months.` : undefined}
                onOpen={open}
              />
              <SideSection side="investment" section={r.investments} empty="No SIP, PPF or other regular investment found yet." onOpen={open} />
              {unsorted.length > 0 ? (
                <View className="gap-3">
                  <SectionHeader title="What are these for?" trailing={String(unsorted.length)} />
                  {unsorted.map((e) => (
                    <UnsortedCard key={e.id} e={e} onOpen={() => open(e.id)} onChoose={async (side) => { await setSide(device.env!, e.id, side, device.now()); device.refresh(); }} />
                  ))}
                </View>
              ) : null}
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
              <SectionHeader title="Next 7 days" trailing={r.weekPaise > 0 ? `${formatINR(r.weekPaise)} due` : undefined} />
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
              {cards.length > 0 ? (
                <View className="gap-2">
                  <SectionHeader title="Card bills, not in the totals" />
                  <Card>
                    {cards.map((e) => (
                      <EntryRow key={e.id} e={e} onPress={() => open(e.id)} />
                    ))}
                  </Card>
                  <Text variant="body-sm" className="text-on-surface-variant">
                    The usual size of the bill. It is not added, because the purchases on the card are already counted.
                  </Text>
                </View>
              ) : null}
              {income.length > 0 ? (
                <View className="gap-2">
                  <SectionHeader title="Money coming in" />
                  <Card>
                    {income.map((e) => (
                      <EntryRow key={e.id} e={e} onPress={() => open(e.id)} />
                    ))}
                  </Card>
                </View>
              ) : null}
              {r.stopped.length + r.stoppedShops.length > 0 ? (
                <View className="gap-2">
                  <SectionHeader title="Stopped by you" />
                  <Card>
                    {r.stopped.map((e) => (
                      <EntryRow key={e.id} e={e} onPress={() => open(e.id)} />
                    ))}
                    {r.stoppedShops.map((s) => (
                      <ShopRow key={s.id} s={s} onPress={() => open(s.id)} />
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
