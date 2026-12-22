import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { Card, DayHeader, EmptyState, FilterChips, Hero, HeroChip, SearchField, TabScreen, Text, TxnRow, ActionBanner } from "../../components";
import { activityList, type ActivityFilter } from "@arthashastra/core/src/views/index";
import { useView } from "../../lib/device";
import { formatDay, formatINR, percent } from "../../lib/format";
import { activityHref } from "../../lib/nav";

const FILTERS = [
  { id: "all", label: "All" },
  { id: "spending", label: "Expenses" },
  { id: "income", label: "Income" },
  { id: "investments", label: "Investments" },
  { id: "own", label: "Own" },
  { id: "review", label: "Needs a label" },
] as const;

const valid = (v: unknown): v is ActivityFilter => FILTERS.some((f) => f.id === v);

export default function Activity() {
  const params = useLocalSearchParams<{ filter?: string }>();
  const router = useRouter();
  const [chosen, setFilter] = useState<ActivityFilter | null>(null);
  const filter: ActivityFilter = chosen ?? (valid(params.filter) ? params.filter : "all");
  const [query, setQuery] = useState("");
  // A link from Home (for example Review) asks for a filter: it wins over an earlier tap on a chip.
  useEffect(() => {
    if (valid(params.filter)) setFilter(null);
  }, [params.filter]);
  const { data: rows, loading } = useView((db) => activityList(db, { filter, query }), [filter, query]);
  const { data: toLabel } = useView((db) => activityList(db, { filter: "review" }));
  const inPaise = (rows ?? []).filter((t) => t.direction === "credit").reduce((a, t) => a + t.amountPaise, 0);
  const outPaise = (rows ?? []).filter((t) => t.direction === "debit").reduce((a, t) => a + t.amountPaise, 0);
  const days: { day: string; net: number; items: NonNullable<typeof rows> }[] = [];
  for (const t of rows ?? []) {
    let d = days[days.length - 1];
    if (!d || d.day !== t.day) {
      d = { day: t.day, net: 0, items: [] };
      days.push(d);
    }
    d.items.push(t);
    d.net += t.direction === "credit" ? t.amountPaise : -t.amountPaise;
  }
  return (
    <TabScreen title="Activity" loading={loading && !rows}>
      {rows && rows.length > 0 ? (
        <Hero label={filter === "investments" ? "Invested" : filter === "spending" ? "Expenses" : "Money out"} value={formatINR(outPaise, { compact: true })} sub={inPaise > 0 ? `Money in ${formatINR(inPaise, { compact: true })}` : undefined}>
          {inPaise > 0 ? <HeroChip text={`${percent(outPaise, inPaise)} paise out of every 100 that came in`} /> : null}
          <Text variant="body-sm" className="text-on-primary-container">
            {rows.length} {rows.length === 1 ? "transaction" : "transactions"} shown
          </Text>
        </Hero>
      ) : null}
      <SearchField value={query} onChangeText={setQuery} />
      <FilterChips options={FILTERS} selected={filter} onSelect={setFilter} />
      {filter !== "review" && toLabel && toLabel.length > 0 ? (
        <ActionBanner icon="label" title={`${toLabel.length} ${toLabel.length === 1 ? "payment needs" : "payments need"} a label`} text="Pick a category and the app learns from it" onPress={() => setFilter("review")} />
      ) : null}
      {rows && rows.length === 0 ? (
        <EmptyState icon="receipt_long" title={query || filter !== "all" ? "Nothing matches" : "No transactions yet"} text={query || filter !== "all" ? "Try another word or filter." : "Transactions appear here once you add a source."} />
      ) : rows ? (
        days.map((d) => (
          <View key={d.day} className="gap-4">
            <DayHeader label={formatDay(d.day)} paise={d.net} />
            <Card>
              {d.items.map((t) => (
                <TxnRow key={t.id} onPress={() => router.push({ pathname: "/transaction", params: { id: t.id, from: activityHref(filter) } })} txn={{ id: t.id, payee: t.payee, categoryLabel: t.categoryLabel, day: t.day, amountPaise: t.amountPaise, direction: t.direction, accountLast4: t.accountLast4 ?? undefined, needsReview: t.needsReview }} />
              ))}
            </Card>
          </View>
        ))
      ) : null}
    </TabScreen>
  );
}
