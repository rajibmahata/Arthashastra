import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { setSide } from "@arthashastra/core/src/agents/set-purpose";
import { dueCalendar, monthOf, recurringMonth, recurringView, shiftMonth } from "@arthashastra/core/src/views/index";
import { BillQuestions, Card, DueRow, EmptyState, EntryRow, IconButton, InsightCard, InsightRow, RecurringBars, MonthHero, MonthSide, MonthSwitcher, SecondaryButton, SectionHeader, ShopRow, TabScreen, Text, UnsortedCard } from "../../components";
import { useDevice, useView } from "../../lib/device";
import { formatINR, monthOnly } from "../../lib/format";
import { kindLook, monthChange } from "../../lib/recurring";

/** Recurring costs one month at a time (CR-096): what is paid, what is still to come, and when each was last paid. */
export default function Recurring() {
  const router = useRouter();
  const device = useDevice();
  const [calendar, setCalendar] = useState(false);
  /** Null is this month, also after midnight on the last day. */
  const [picked, setPicked] = useState<string | null>(null);
  const { data: r } = useView((db, now) => recurringView(db, now));
  const { data: m } = useView((db, now) => recurringMonth(db, now, picked), [picked]);
  const thisMonth = monthOf(new Date(device.now()).toISOString());
  const month = calendar ? (picked ?? thisMonth) : (m?.month ?? thisMonth);
  const { data: cal } = useView((db) => (calendar ? dueCalendar(db, month) : null), [calendar, month]);
  const go = (to: string): void => setPicked(to === thisMonth ? null : to);
  // The monthly report opens the month it shows. The address is then cleared, so the arrows are in charge.
  const { month: asked } = useLocalSearchParams<{ month?: string }>();
  useEffect(() => {
    if (!asked || !/^\d{4}-\d{2}$/.test(asked)) return;
    setCalendar(false);
    setPicked(asked < thisMonth ? asked : null);
    router.setParams({ month: undefined });
  }, [asked, router, thisMonth]);
  const open = (id: string): void => router.push({ pathname: "/recurring-item", params: { id, from: "/recurring" } } as never);
  const addOne = (): void => router.push("/recurring-item?from=%2Frecurring" as never);
  const entries = r?.entries ?? [];
  const unsorted = entries.filter((e) => e.list === "unsorted");
  const apart = entries.filter((e) => e.list === "card" || e.list === "income");
  const before = m && m.beforePaise !== null ? shiftMonth(m.month, -1) : null;
  const tools = r && !r.empty ? (
    <View className="flex-row">
      <IconButton icon={calendar ? "receipt_long" : "calendar_month"} label={calendar ? "Show the list" : "Show the calendar"} onPress={() => { setCalendar(!calendar); if (picked && picked > thisMonth) setPicked(null); }} />
      <IconButton icon="add" label="Add one yourself" onPress={addOne} />
    </View>
  ) : null;
  return (
    <TabScreen title="Recurring" trailing={tools}>
      {r?.empty ? (
        <>
          <EmptyState icon="event_repeat" title="Nothing repeats yet" text="After three payments to the same place at a steady gap, Arthashastra spots the pattern and shows it here. You can also add rent, bills or an EMI yourself." />
          <SecondaryButton icon="add" label="Add one yourself" onPress={addOne} />
        </>
      ) : r && m ? (
        <>
          <MonthSwitcher month={month} onPrev={() => go(shiftMonth(month, -1))} onNext={() => go(shiftMonth(month, 1))} canPrev={month > m.firstMonth} canNext={calendar || month < thisMonth} />
          {calendar && cal ? (
            <Calendar cal={cal} onOpen={open} />
          ) : (
            <>
              <MonthHero m={m} change={!m.current && before !== null ? monthChange(m.totalPaise, m.beforePaise!, before) : null} />
              {m.current ? <BillQuestions /> : null}
              <MonthSide side="expense" section={m.expenses} current={m.current} before={before} empty="No recurring expense in this month." onOpen={open} />
              <MonthSide side="investment" section={m.investments} current={m.current} before={before} empty="No SIP, PPF or other regular investment in this month." onOpen={open} />
              {m.current && unsorted.length > 0 ? (
                <View className="gap-3">
                  <SectionHeader title="What are these for?" trailing={String(unsorted.length)} />
                  {unsorted.map((e) => (
                    <UnsortedCard key={e.id} e={e} onOpen={() => open(e.id)} onChoose={async (side) => { await setSide(device.env!, e.id, side, device.now()); device.refresh(); }} />
                  ))}
                </View>
              ) : null}
              {m.history.length > 1 ? (
                <View className="gap-2">
                  <SectionHeader title={`Last ${m.history.length} months`} />
                  <RecurringBars history={m.history} selected={m.month} onPick={go} />
                </View>
              ) : null}
              {m.current && r.radar.length > 0 ? (
                <View className="gap-3">
                  <SectionHeader title="Radar alerts" trailing={`${r.radar.length} ${r.radar.length === 1 ? "alert" : "alerts"}`} />
                  <InsightRow>
                    {r.radar.map((a) => (
                      <InsightCard key={a.id} icon="event_repeat" tone="alert" title={a.title} text={a.text} />
                    ))}
                  </InsightRow>
                </View>
              ) : null}
              {m.current && apart.length > 0 ? (
                <View className="gap-2">
                  <SectionHeader title="Not in the totals" />
                  <Card>
                    {apart.map((e) => (
                      <EntryRow key={e.id} e={e} onPress={() => open(e.id)} />
                    ))}
                  </Card>
                  {apart.some((e) => e.list === "card") ? (
                    <Text variant="body-sm" className="text-on-surface-variant">
                      A card bill is not added, because the purchases on the card are already counted.
                    </Text>
                  ) : null}
                </View>
              ) : null}
              {m.current && r.stopped.length + r.stoppedShops.length > 0 ? (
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
            </>
          )}
        </>
      ) : null}
    </TabScreen>
  );
}

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function Calendar({ cal, onOpen }: { cal: ReturnType<typeof dueCalendar>; onOpen: (id: string) => void }) {
  const name = monthOnly(cal.month);
  const due = cal.weeks.flat().filter((c) => c && c.items.length > 0);
  return (
    <View className="gap-3">
      <Text variant="body-sm" className="text-on-surface-variant">
        {cal.count} {cal.count === 1 ? "payment" : "payments"}, {formatINR(cal.totalPaise)} due in {name}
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
            <DueRow key={`${c!.day}-${it.id}`} name={it.name} onPress={() => onOpen(it.id)} icon={kindLook(it.kind).icon} sub={kindLook(it.kind).label} whenText={`${c!.dayOfMonth} ${name}`} amountPaise={it.amountPaise} daysUntil={0} tone="neutral" />
          )),
        )}
      </Card>
    </View>
  );
}
