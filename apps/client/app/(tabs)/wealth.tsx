import { groupHoldings, wealthView } from "@arthashastra/core/src/views/index";
import { View } from "react-native";
import { Card, EmptyState, HoldingRow, InfoBanner, NetWorthCard, TabScreen, Text } from "../../components";
import { useView } from "../../lib/device";
import { formatINR, maskLast4 } from "../../lib/format";

export default function Wealth() {
  const { data: w } = useView((db) => wealthView(db));
  return (
    <TabScreen title="Wealth">
      {w?.empty ? (
        <EmptyState icon="trending_up" title="No holdings yet" text="Add a CAS statement or your Excel tracker to see what you own." />
      ) : w ? (
        <>
          <NetWorthCard netPaise={w.netPaise} assetsPaise={w.totalPaise} loansPaise={w.loansPaise} />
          {w.loansPaise > 0 ? <InfoBanner tone="info" text="Loans show the amount sanctioned, not what is left to pay." /> : null}
          {groupHoldings(w.items).map((g) => (
            <View key={g.key} className="gap-2">
              <View className="flex-row items-baseline justify-between">
                <Text variant="title-lg" accessibilityRole="header">
                  {g.title}
                </Text>
                <Text variant="label-lg" className="text-on-surface-variant">
                  {g.items.length > 1 ? `${g.items.length} holdings, ` : ""}
                  {formatINR(g.totalPaise, { compact: true })}
                </Text>
              </View>
              <Card>
                {g.items.map((i) => (
                  <HoldingRow key={i.id} name={i.name} source={i.source} asOf={i.asOf} valuePaise={i.valuePaise} />
                ))}
              </Card>
            </View>
          ))}
          {w.accounts.length > 0 ? (
            <>
              <Text variant="title-lg" accessibilityRole="header">
                Bank balances
              </Text>
              <Card>
                {w.accounts.map((a) => (
                  <HoldingRow key={a.id} name={a.name} source={a.last4 ? maskLast4(a.last4) : "Bank"} asOf="" valuePaise={a.balancePaise} />
                ))}
              </Card>
            </>
          ) : null}
          <Text variant="body-sm" className="text-on-surface-variant">
            Total you own {formatINR(w.totalPaise, { compact: true })}. This is a record of what you have, not a suggestion to buy or sell.
          </Text>
        </>
      ) : null}
    </TabScreen>
  );
}
