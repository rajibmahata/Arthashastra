import { useState } from "react";
import { Platform, View } from "react-native";
import { exportBackup, importBackup, transactionsCsv } from "@arthashastra/core/src/account/index";
import { istDay } from "@arthashastra/core/src/agents/ledger";
import { Card, FormError, InfoBanner, PrimaryButton, SecondaryButton, SubScreen, Text } from "../components";
import { download, pickFile, useAction } from "../lib/account";
import { useAuth } from "../lib/auth-context";
import { useDevice } from "../lib/device";

/** AC16.1: a CSV to read elsewhere, and an encrypted backup file that restores on a fresh device. */
export default function Backup() {
  const { session } = useAuth();
  const device = useDevice();
  const { busy, error, run } = useAction();
  const [done, setDone] = useState<string | null>(null);
  const act = (work: () => Promise<void>) => {
    setDone(null); // an old success must not stand next to a new error
    return run(work);
  };
  const today = istDay(new Date(device.now()).toISOString());
  const ready = !!(device.db && device.engine && session);

  return (
    <SubScreen title="Export and backup">
      <Card>
        <Text variant="title-md">Transactions as a spreadsheet</Text>
        <Text variant="body-sm" className="text-on-surface-variant">
          A CSV file with one line per transaction. Only the last 4 digits of an account are included. The file is not encrypted: keep it somewhere safe.
        </Text>
        <View className="mt-3 self-start">
          <SecondaryButton
            label="Download CSV"
            disabled={!ready}
            onPress={() =>
              void act(async () => {
                await download(`arthashastra-transactions-${today}.csv`, transactionsCsv(device.db!), "text/csv");
                setDone(Platform.OS === "web" ? "Your CSV was saved" : "Your CSV is ready");
              })
            }
          />
        </View>
      </Card>
      <Card>
        <Text variant="title-md">Backup file</Text>
        <Text variant="body-sm" className="text-on-surface-variant">
          Everything on this device, locked with your data key. It opens only for your account, on any of your devices. Restoring adds what is missing and never changes what is already here.
        </Text>
        <View className="mt-3 gap-3 self-start">
          <PrimaryButton
            label="Download backup file"
            disabled={!ready || busy}
            onPress={() =>
              void act(async () => {
                const bytes = await exportBackup(device.db!, session!.dk);
                await download(`arthashastra-backup-${today}.arthabackup`, bytes, "application/octet-stream");
                setDone(Platform.OS === "web" ? "Your backup file was saved" : "Your backup file is ready");
              })
            }
          />
          <SecondaryButton
            label="Restore from backup file"
            disabled={!ready || busy}
            onPress={() =>
              void act(async () => {
                const bytes = await pickFile(".arthabackup,application/octet-stream");
                if (!bytes) return;
                const r = await importBackup(device.engine!, device.db!, session!.dk, bytes);
                device.refresh();
                setDone(`Restored ${r.restored} ${r.restored === 1 ? "item" : "items"}. ${r.skipped} ${r.skipped === 1 ? "was" : "were"} already here`);
              })
            }
          />
        </View>
      </Card>
      <FormError message={error} />
      {done ? <InfoBanner tone="success" text={done} /> : null}
    </SubScreen>
  );
}
