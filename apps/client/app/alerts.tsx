import { View } from "react-native";
import { alertList } from "@arthashastra/core/src/views/index";
import { dismissAlert, snoozeAlert } from "@arthashastra/core/src/agents/alerts";
import { Card, EmptyState, FormError, SecondaryButton, SubScreen, Text } from "../components";
import { useAction } from "../lib/account";
import { useDevice, useView } from "../lib/device";

const DAY_MS = 86_400_000;

export default function Alerts() {
  const device = useDevice();
  const { data: alerts } = useView((db, now) => alertList(db, now));
  const { error, run } = useAction();
  const act = (work: () => Promise<void>): Promise<boolean> =>
    run(async () => {
      await work();
      device.refresh();
    });
  return (
    <SubScreen title="Alerts" back="/(tabs)">
      <FormError message={error} />
      {alerts && alerts.length === 0 ? (
        <EmptyState icon="notifications" title="No alerts" text="Due dates, price changes and low balances show up here." />
      ) : alerts ? (
        alerts.map((a) => (
          <Card key={a.id}>
            <Text variant="title-md">{a.title}</Text>
            <Text variant="body-md" className="text-on-surface-variant">
              {a.body}
            </Text>
            {device.engine ? (
              <View className="mt-3 flex-row flex-wrap gap-3">
                <SecondaryButton label="Dismiss" onPress={() => void act(() => dismissAlert({ db: device.db!, engine: device.engine! }, a.id))} />
                <SecondaryButton label="Snooze a day" onPress={() => void act(() => snoozeAlert({ db: device.db!, engine: device.engine! }, a.id, new Date(device.now() + DAY_MS).toISOString()))} />
              </View>
            ) : null}
          </Card>
        ))
      ) : null}
    </SubScreen>
  );
}
