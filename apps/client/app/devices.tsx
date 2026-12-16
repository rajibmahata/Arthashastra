import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import type { DeviceInfo } from "@arthashastra/core/src/account/index";
import { Card, EmptyState, ErrorState, FormError, SecondaryButton, Skeleton, SubScreen, Text } from "../components";
import { describe, useAccountApi, useAction } from "../lib/account";
import { useDevice } from "../lib/device";
import { formatDay } from "../lib/format";
import { getDeviceId } from "../lib/sync-link";
import { useAuth } from "../lib/auth-context";

const SYNC = { syncing: "Syncing now", synced: "Up to date with your other devices", offline: "Not synced. This device has the latest it could get", local: "Demo data on this device only" } as const;

/** K4: where your data syncs, last sync, changes waiting, and revoke. The server lists names only: it holds nothing else about a device. */
export default function Devices() {
  const api = useAccountApi();
  const device = useDevice();
  const { vault } = useAuth();
  const [list, setList] = useState<DeviceInfo[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const { error, run } = useAction();
  const mine = vault ? getDeviceId(vault.email) : null;

  const load = useCallback(() => {
    setFailed(null);
    api.devices().then(setList, (e) => setFailed(describe(e)));
  }, [api]);
  useEffect(load, [load]);

  const pending = device.engine?.pendingCount() ?? 0;
  return (
    <SubScreen title="Devices and sync">
      <Card tone="low">
        <Text variant="title-md">This device</Text>
        <Text variant="body-md" className="text-on-surface-variant">
          {SYNC[device.sync]}
        </Text>
        <Text variant="body-sm" className="text-on-surface-variant">
          {pending === 0 ? "No changes waiting to be sent" : `${pending} changes waiting to be sent`}
        </Text>
        <View className="mt-3 self-start">
          <SecondaryButton label="Sync now" onPress={() => void device.syncNow().then(load)} />
        </View>
      </Card>
      <Text variant="title-lg" accessibilityRole="header">
        Your devices
      </Text>
      <FormError message={error} />
      {failed ? (
        <ErrorState text={failed} onRetry={load} />
      ) : list === null ? (
        <Skeleton height={80} />
      ) : list.length === 0 ? (
        <EmptyState icon="devices" title="No devices yet" text="Devices appear here once they sync." />
      ) : (
        <Card>
          {list.map((d) => (
            <View key={d.id} className="min-h-[56px] flex-row items-center gap-3 py-2">
              <View className="flex-1">
                <Text variant="title-md">
                  {d.name}
                  {d.id === mine ? " (this device)" : ""}
                </Text>
                <Text variant="body-sm" className="text-on-surface-variant">
                  {d.platform === "web" ? "Browser" : "Android"} · added {formatDay(d.created_at, true)}
                  {d.last_seen_at ? ` · last sync ${formatDay(d.last_seen_at, true)}` : ""}
                </Text>
              </View>
              {d.id === mine ? null : <SecondaryButton label={`Remove ${d.name}`} onPress={() => void run(async () => { await api.revokeDevice(d.id); load(); })} />}
            </View>
          ))}
        </Card>
      )}
      <Text variant="body-sm" className="text-on-surface-variant">
        A removed device can no longer sync. Data already on it stays there until it is wiped.
      </Text>
    </SubScreen>
  );
}
