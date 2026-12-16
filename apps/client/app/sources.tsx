import { useRouter } from "expo-router";
import { Card, NavRow, SourceRow, SubScreen, Text } from "../components";
import { useAuth } from "../lib/auth-context";
import { useDevice } from "../lib/device";

const SYNC = { syncing: "Syncing now", synced: "Up to date", offline: "Not synced", local: "Demo data" } as const;

/** Sources and security (Stitch sources_security). Uploads arrive in the next step; everything about the account is here. */
export default function Sources() {
  const router = useRouter();
  const auth = useAuth();
  const device = useDevice();
  const go = (path: string) => () => router.push(path as never);
  return (
    <SubScreen title="Sources and security" back="/">
      <Text variant="title-lg" accessibilityRole="header">
        Data sources
      </Text>
      <Card>
        <SourceRow title="Android companion" sub="Reads bank messages on your phone. Only bank senders are read" badge="Coming soon" />
        <SourceRow title="Bank statement" sub="PDF, CSV or Excel. The password is asked, never saved" actionLabel="Upload" onAction={go("/upload?kind=statement")} />
        <SourceRow title="CAS (mutual funds and demat)" sub="Upload your consolidated statement" actionLabel="Upload" onAction={go("/upload?kind=cas")} />
        <SourceRow title="Excel tracker" sub="FD, PPF, EPF and loan schedules" actionLabel="Import" onAction={go("/upload?kind=excel")} />
      </Card>
      <Text variant="title-lg" accessibilityRole="header">
        Account and security
      </Text>
      <Card>
        <NavRow icon="account_balance" title="Accounts and UPI IDs" sub="Which accounts are yours" onPress={go("/accounts")} />
        <NavRow icon="subscriptions" title="Categories and rules" sub="Rules you made, and the categories" onPress={go("/rules")} />
        <NavRow icon="notifications" title="Notifications" sub="Which alerts to be told about" onPress={go("/notifications")} />
        <NavRow icon="verified_user" title="Validation status" sub="What did not match the bank" onPress={go("/validation")} />
        <NavRow icon="devices" title="Devices and sync" sub={SYNC[device.sync]} onPress={go("/devices")} />
        <NavRow icon="shield_lock" title="Security" sub="Sessions, password, lock" onPress={go("/security")} />
        <NavRow icon="backup" title="Export and backup" sub="CSV of your transactions, encrypted backup file" onPress={go("/backup")} />
        {auth.session?.role === "admin" ? <NavRow icon="verified_user" title="Admin panel" sub="Recovery requests and users" onPress={go("/admin")} /> : null}
        <NavRow icon="delete" title="Delete account" sub="Removes your account and wipes this device" onPress={go("/delete-account")} />
      </Card>
    </SubScreen>
  );
}
