import { View } from "react-native";
import { categoryGroups, deleteRule, setRuleActive, userRuleList } from "@arthashastra/core/src/agents/rules";
import { Card, EmptyState, FormError, SecondaryButton, SubScreen, Text, ToggleRow } from "../components";
import { useAction } from "../lib/account";
import { useDevice, useView } from "../lib/device";

/** S9: the rules you made by fixing labels, and the categories the app uses. */
export default function Rules() {
  const device = useDevice();
  const { data, loading } = useView((db) => ({ rules: device.env ? userRuleList(device.env) : [], groups: categoryGroups(db) }));
  const { error, run } = useAction();
  return (
    <SubScreen title="Categories and rules" loading={loading && !data}>
      <Text variant="title-lg">Your rules</Text>
      <Text variant="body-md" className="text-on-surface-variant">
        A rule is made when you fix a label and choose to remember it. Switch one off to stop it for new payments. Deleting a rule keeps the labels it already gave.
      </Text>
      <FormError message={error} />
      {data && data.rules.length === 0 ? (
        <EmptyState icon="sync" title="No rules yet" text="Open a payment from Activity, choose a category and keep Remember on. The rule appears here." />
      ) : (
        data?.rules.map((r) => (
          <Card key={r.id}>
            <ToggleRow
              icon="sync"
              title={`${r.payee ?? "A payee"} is ${r.categoryName}`}
              sub={`${r.labelled} payments labelled by this rule`}
              value={r.active}
              onChange={(v) => void run(async () => { await setRuleActive(device.env!, r.id, v); device.refresh(); })}
            />
            <View className="self-start">
              <SecondaryButton label={`Delete rule for ${r.payee ?? "this payee"}`} onPress={() => void run(async () => { await deleteRule(device.env!, r.id); device.refresh(); })} />
            </View>
          </Card>
        ))
      )}
      <Text variant="title-lg">Categories</Text>
      {data?.groups.map((g) => (
        <Card key={g.flow}>
          <Text variant="title-md">{g.name}</Text>
          {g.items.map((i) => (
            <View key={i.key} className="flex-row justify-between py-1">
              <Text variant="body-md">{i.name}</Text>
              <Text variant="body-sm" className="text-on-surface-variant">
                {i.transactions}
              </Text>
            </View>
          ))}
        </Card>
      ))}
    </SubScreen>
  );
}
