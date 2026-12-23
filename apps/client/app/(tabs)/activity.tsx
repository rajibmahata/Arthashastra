import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { ActionBanner, Card, DayHeader, EmptyState, FilterChips, Hero, HeroChip, HeroStat, MonthSwitcher, SearchField, SecondaryButton, TabScreen, Text, TxnRow } from "../../components";
import { istDay } from "@arthashastra/core/src/agents/ledger";
import { activityList, flowTotals, latestMonth, monthRange, reviewCount, shiftMonth, type ActivityFilter } from "@arthashastra/core/src/views/index";
import { useDevice, useView } from "../../lib/device";
import { byDay, dayName } from "../../lib/activity";
import { formatINR, formatMonth, percent } from "../../lib/format";
import { activityHref } from "../../lib/nav";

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

/** One month at a time. A search and the payments waiting for a label look through every month. */
export default function Activity() {
  const params = useLocalSearchParams<{ filter?: string; month?: string }>();
  const router = useRouter();
  const device = useDevice();
  const filter: ActivityFilter = valid(params.filter) ? params.filter : "all";
  const setFilter = (next: ActivityFilter): void => router.setParams({ filter: next });
  const [query, setQuery] = useState("");
  const today = istDay(new Date(device.now()).toISOString());
  const { data: newest } = useView((db) => latestMonth(db));
  // Opens on the newest month that has something in it: a statement of last month must not open on an empty page.
  const month = isMonth(params.month) ? params.month : newest && newest < today.slice(0, 7) ? newest : today.slice(0, 7);
  const everything = filter === "review" || query.trim() !== "";
  const scope = everything ? "all" : month;
  const [shown, setShown] = useState({ key: "", limit: PAGE });
  const key = `${filter}|${scope}|${query}`;
  const limit = shown.key === key ? shown.limit : PAGE;
  const { data: found } = useView((db) => activityList(db, { filter, query, limit: limit + 1, ...(everything ? {} : { month }) }), [filter, query, scope, limit]);
  const { data: waiting } = useView((db) => reviewCount(db));
  const { data: totals } = useView((db) => {
    const { from, to } = monthRange(month);
    return flowTotals(db, from, to);
  }, [month]);
  const more = (found?.length ?? 0) > limit;
  const rows = more ? found!.slice(0, limit) : found;
  const listed = (rows ?? []).reduce((a, t) => a + t.amountPaise, 0);
  const goMonth = (by: number): void => router.setParams({ month: shiftMonth(month, by) });
  const from = activityHref(filter, isMonth(params.month) ? params.month : undefined);

  return (
    <TabScreen title="Activity">
      {newest ? (
        <>
          {everything ? null : <MonthSwitcher month={month} onPrev={() => goMonth(-1)} onNext={() => goMonth(1)} canNext={month < today.slice(0, 7)} />}
          {everything || !rows || rows.length === 0 ? null : filter === "all" && totals ? (
            <View className="gap-4 rounded-xl bg-primary-container p-5">
              <View className="flex-row gap-2">
                <HeroStat label="Money in" paise={totals.incomePaise} />
                <HeroStat label="Money out" paise={totals.spentPaise} />
              </View>
              {totals.incomePaise > 0 ? (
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
              {more ? null : <HeroChip text={`${rows.length} ${rows.length === 1 ? "transaction" : "transactions"}`} />}
            </View>
          ) : (
            <Hero
              label={filter === "investments" ? "Invested" : filter === "spending" ? "Expenses" : filter === "income" ? "Money in" : "Moved between your accounts"}
              value={formatINR(filter === "income" ? (totals?.incomePaise ?? 0) : filter === "own" ? (totals?.movedPaise ?? 0) : listed, { compact: true })}
              sub={`${more ? `${limit}+` : rows.length} ${rows.length === 1 ? "transaction" : "transactions"} in ${formatMonth(month)}`}
            />
          )}
        </>
      ) : null}
      <SearchField value={query} onChangeText={setQuery} />
      <FilterChips options={FILTERS} selected={filter} onSelect={setFilter} />
      {filter !== "review" && waiting ? (
        <ActionBanner icon="label" title={`${waiting} ${waiting === 1 ? "payment needs" : "payments need"} a label`} text="Pick a category and the app learns from it" onPress={() => setFilter("review")} />
      ) : null}
      {rows && rows.length === 0 ? (
        !newest ? (
          <EmptyState icon="receipt_long" title="No transactions yet" text="Transactions appear here once you add a source." />
        ) : filter === "review" && query.trim() === "" ? (
          <EmptyState icon="check_circle" title="Everything has a label" text="Payments the app is not sure about show up here." />
        ) : (
          <EmptyState icon="receipt_long" title="Nothing matches" text={everything ? "Try another word or filter." : `Nothing here in ${formatMonth(month)}. Try another month or filter.`} />
        )
      ) : rows ? (
        <>
          {everything ? (
            <Text variant="body-sm" className="text-on-surface-variant">
              {more ? `Newest ${limit}` : rows.length} {rows.length === 1 ? "transaction" : "transactions"} from every month
            </Text>
          ) : null}
          {byDay(rows).map((d) => (
            <View key={d.day} className="gap-4">
              <DayHeader label={dayName(d.day, today)} paise={d.netPaise} />
              <Card>
                {d.items.map((t) => (
                  <TxnRow key={t.id} hideDay onPress={() => router.push({ pathname: "/transaction", params: { id: t.id, from } })} txn={{ id: t.id, payee: t.payee, categoryLabel: t.categoryLabel, day: t.day, amountPaise: t.amountPaise, direction: t.direction, accountLast4: t.accountLast4 ?? undefined, needsReview: t.needsReview }} />
                ))}
              </Card>
            </View>
          ))}
          {more ? <SecondaryButton label="Show more" onPress={() => setShown({ key, limit: limit + PAGE })} /> : null}
        </>
      ) : null}
    </TabScreen>
  );
}
