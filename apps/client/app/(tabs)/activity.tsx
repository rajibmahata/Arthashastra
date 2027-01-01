import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { ActionBanner, DayPicker, EmptyState, FilterChips, Hero, HeroChip, HeroStat, MonthEndCard, MonthSwitcher, PaymentList, SearchField, SecondaryButton, SuspectCard, TabScreen, Text } from "../../components";
import { suspectedDuplicates } from "@arthashastra/core/src/agents/duplicates";
import { istDay } from "@arthashastra/core/src/agents/ledger";
import { activityDays, activityList, dayRange, flowTotals, latestMonth, monthRange, reviewCount, shiftMonth, type ActivityFilter } from "@arthashastra/core/src/views/index";
import { useDevice, useView } from "../../lib/device";
import { formatDay, formatINR, formatMonth, longDay, percent } from "../../lib/format";
import { activityHref, isDay, paymentsHref, reportHref } from "../../lib/nav";
import { movedAway } from "../../lib/activity";

const FILTERS = [
  { id: "all", label: "All" },
  { id: "spending", label: "Expenses" },
  { id: "income", label: "Income" },
  { id: "investments", label: "Investments" },
  { id: "own", label: "Own" },
  { id: "review", label: "Needs a label" },
] as const;
const PAGE = 100;

const valid = (v: unknown): v is ActivityFilter => FILTERS.some((f) => f.id === v);
const isMonth = (v: unknown): v is string => typeof v === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);

/** One month at a time, or one day of it (CR-089). A search and the payments waiting for a label look through every month,
 * or through the day when one is picked. */
export default function Activity() {
  const params = useLocalSearchParams<{ filter?: string; month?: string; day?: string }>();
  const router = useRouter();
  const device = useDevice();
  const filter: ActivityFilter = valid(params.filter) ? params.filter : "all";
  const setFilter = (next: ActivityFilter): void => router.setParams({ filter: next });
  const [query, setQuery] = useState("");
  const today = istDay(new Date(device.now()).toISOString());
  const { data: newest } = useView((db) => latestMonth(db));
  // Opens on the newest month that has something in it: a statement of last month must not open on an empty page.
  const day = isDay(params.day) ? params.day : undefined;
  const month = day ? day.slice(0, 7) : isMonth(params.month) ? params.month : newest && newest < today.slice(0, 7) ? newest : today.slice(0, 7);
  const looking = filter === "review" || query.trim() !== "";
  const everything = looking && !day;
  const scope = everything ? "all" : (day ?? month);
  const [shown, setShown] = useState({ key: "", limit: PAGE });
  const key = `${filter}|${scope}|${query}`;
  const limit = shown.key === key ? shown.limit : PAGE;
  const { data: found } = useView((db) => activityList(db, { filter, query, limit: limit + 1, ...(everything ? {} : { month, day }) }), [filter, query, scope, limit]);
  const { data: waiting } = useView((db) => reviewCount(db));
  const { data: totals } = useView((db) => {
    const { from, to } = day ? dayRange(day) : monthRange(month);
    return flowTotals(db, from, to);
  }, [month, day]);
  const { data: suspects } = useView((db) => suspectedDuplicates(db, Infinity));
  const more = (found?.length ?? 0) > limit;
  const rows = more ? found!.slice(0, limit) : found;
  const inMonth = (rows ?? []).filter((t) => !t.duplicate && !t.notPayment && (everything || !movedAway(t, month)));
  const counted = inMonth.length;
  // A payment moved to next month can be looked at before that month begins.
  const lastMonth = newest && newest > today.slice(0, 7) ? newest : today.slice(0, 7);
  const listed = inMonth.reduce((a, t) => a + t.amountPaise, 0);
  const goMonth = (by: number): void => router.setParams({ month: shiftMonth(month, by), day: undefined });
  const [browsed, setBrowsed] = useState<string | null>(null);
  const { data: busy } = useView((db) => (browsed ? activityDays(db, browsed, { filter, query }) : null), [browsed, filter, query]);
  const from = activityHref(filter, isMonth(params.month) ? params.month : undefined, day);
  const when = day ? `on ${formatDay(day)}` : `in ${formatMonth(month)}`;

  return (
    <TabScreen
      title="Activity"
      trailing={
        newest ? (
          <DayPicker
            day={day}
            month={browsed}
            lastMonth={lastMonth}
            today={today}
            busy={busy ?? null}
            onOpen={() => setBrowsed(month)}
            onMonth={setBrowsed}
            onClose={() => setBrowsed(null)}
            onPick={(d) => router.setParams(d ? { day: d, month: d.slice(0, 7) } : { day: undefined, month: browsed ?? month })}
          />
        ) : null
      }
    >
      {newest ? (
        <>
          {everything ? null : <MonthSwitcher month={month} onPrev={() => goMonth(-1)} onNext={() => goMonth(1)} canNext={month < lastMonth} />}
          {looking || !rows || rows.length === 0 ? null : filter === "all" && totals ? (
            <View className="gap-4 rounded-xl bg-primary-container p-5">
              {day ? (
                <Text variant="title-md" className="text-on-primary-container">
                  {longDay(day)}
                </Text>
              ) : null}
              <View className="flex-row gap-2">
                <HeroStat label="Money in" paise={totals.incomePaise} onPress={() => router.push(paymentsHref({ of: "income", month, day }, { from }) as never)} />
                <HeroStat label="Money out" paise={totals.spentPaise} onPress={() => router.push(paymentsHref({ of: "spent", month, day }, { from }) as never)} />
              </View>
              {!day && totals.incomePaise > 0 ? (
                <View className="gap-2">
                  <View accessible accessibilityRole="progressbar" accessibilityLabel="Share of income spent" accessibilityValue={{ min: 0, max: 100, now: Math.min(100, percent(totals.spentPaise, totals.incomePaise)) }} className="h-2 overflow-hidden rounded-full bg-on-primary-container/20">
                    <View className="h-2 rounded-full bg-on-primary-container" style={{ width: `${Math.min(100, percent(totals.spentPaise, totals.incomePaise))}%` }} />
                  </View>
                  <Text variant="body-sm" className="text-on-primary-container">
                    {totals.spentPaise > totals.incomePaise
                      ? `You spent ${formatINR(totals.spentPaise - totals.incomePaise)} more than came in`
                      : `You spent ${percent(totals.spentPaise, totals.incomePaise)} paise of every rupee that came in`}
                  </Text>
                </View>
              ) : null}
              {more ? null : <HeroChip text={`${counted} ${counted === 1 ? "transaction" : "transactions"}`} />}
            </View>
          ) : (
            <Hero
              label={filter === "investments" ? "Invested" : filter === "spending" ? "Expenses" : filter === "income" ? "Money in" : "Moved between your accounts"}
              value={formatINR(filter === "income" ? (totals?.incomePaise ?? 0) : filter === "own" ? (totals?.movedPaise ?? 0) : listed, { compact: true })}
              sub={`${more ? `${limit}+` : counted} ${counted === 1 ? "transaction" : "transactions"} ${when}`}
            />
          )}
        </>
      ) : null}
      {!looking && !day && filter === "all" && totals && totals.incomePaise + totals.spentPaise > 0 ? (
        <SecondaryButton icon="bar_chart" label={`Report of ${formatMonth(month)}`} onPress={() => router.push(reportHref(month, from) as never)} />
      ) : null}
      {everything || day ? null : <MonthEndCard />}
      {suspects && !everything && !day ? <SuspectCard suspects={suspects} /> : null}
      <SearchField value={query} onChangeText={setQuery} />
      <FilterChips options={FILTERS} selected={filter} onSelect={setFilter} />
      {filter !== "review" && waiting && !day ? (
        <ActionBanner icon="label" title={`${waiting} ${waiting === 1 ? "payment needs" : "payments need"} a label`} text="Pick a category and the app learns from it" onPress={() => setFilter("review")} />
      ) : null}
      {rows && rows.length === 0 ? (
        !newest ? (
          <EmptyState icon="receipt_long" title="No transactions yet" text="Transactions appear here once you add a source." />
        ) : filter === "review" && query.trim() === "" && !day ? (
          <EmptyState icon="check_circle" title="Everything has a label" text="Payments the app is not sure about show up here." />
        ) : (
          <EmptyState icon="receipt_long" title="Nothing matches" text={everything ? "Try another word or filter." : `Nothing here ${when}. Try another ${day ? "day" : "month"} or filter.`} />
        )
      ) : rows ? (
        <>
          {looking ? (
            <Text variant="body-sm" className="text-on-surface-variant">
              {more ? `Newest ${limit}` : rows.length} {rows.length === 1 ? "transaction" : "transactions"} {day ? when : "from every month"}
            </Text>
          ) : null}
          <PaymentList rows={rows} month={everything ? undefined : month} today={today} from={from} />
          {more ? <SecondaryButton label="Show more" onPress={() => setShown({ key, limit: limit + PAGE })} /> : null}
        </>
      ) : null}
    </TabScreen>
  );
}
