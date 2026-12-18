import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Card, EmptyState, FilterChips, SearchField, TabScreen, Text, TxnRow } from "../../components";
import { activityList, type ActivityFilter } from "@arthashastra/core/src/views/index";
import { useView } from "../../lib/device";
import { activityHref } from "../../lib/nav";

const FILTERS = [
  { id: "all", label: "All" },
  { id: "spending", label: "Spending" },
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
  const { data: rows } = useView((db) => activityList(db, { filter, query }), [filter, query]);
  return (
    <TabScreen title="Activity">
      <SearchField value={query} onChangeText={setQuery} />
      <FilterChips options={FILTERS} selected={filter} onSelect={setFilter} />
      {rows && rows.length === 0 ? (
        <EmptyState icon="receipt_long" title={query || filter !== "all" ? "Nothing matches" : "No transactions yet"} text={query || filter !== "all" ? "Try another word or filter." : "Transactions appear here once you add a source."} />
      ) : rows ? (
        <Card>
          <Text variant="label-md" className="text-on-surface-variant">
            {rows.length} {rows.length === 1 ? "transaction" : "transactions"}
          </Text>
          {rows.map((t) => (
            <TxnRow key={t.id} onPress={() => router.push({ pathname: "/transaction", params: { id: t.id, from: activityHref(filter) } })} txn={{ id: t.id, payee: t.payee, categoryLabel: t.categoryLabel, day: t.day, amountPaise: t.amountPaise, direction: t.direction, accountLast4: t.accountLast4 ?? undefined, icon: t.direction === "credit" ? "payments" : "receipt_long", needsReview: t.needsReview }} />
          ))}
        </Card>
      ) : null}
    </TabScreen>
  );
}
