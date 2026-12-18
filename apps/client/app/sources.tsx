import { SHORTCUT_ENABLED } from "../lib/config";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Card, NavRow, SourceRow, SubScreen, Text } from "../components";
import { useAuth } from "../lib/auth-context";
import { useDevice } from "../lib/device";
import { hasSmsPermission, importSms, requestSmsPermission, smsSupported } from "../lib/sms";
import { openingTick } from "../lib/tick";

const SYNC = { syncing: "Syncing now", synced: "Up to date", offline: "Not synced", local: "Demo data" } as const;

/** Sources and security (Stitch sources_security). Uploads arrive in the next step; everything about the account is here. */
export default function Sources() {
  const router = useRouter();
  const auth = useAuth();
  const device = useDevice();
  const [perm, setPerm] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    void hasSmsPermission().then(setPerm);
  }, []);
  const read = async () => {
    if (!device.env || !auth.vault) return;
    setNote("Reading messages");
    try {
      const r = await importSms(device.env, auth.vault.email, device.now());
      await openingTick(device.env, auth.vault.email, device.now);
      device.refresh();
      setNote(r ? `${r.read} messages looked at: ${r.created + r.merged} new transactions, ${r.dropped} ignored, ${r.scam > 0 ? `${r.scam} look like scams and were skipped, never saved, ` : ""}${r.failed} could not be read` : "Messages are not allowed yet");
    } catch {
      setNote("Could not read messages. Check your connection and try again");
    }
  };
  const sms = {
    perm,
    note,
    read,
    allow: async () => {
      const ok = await requestSmsPermission();
      setPerm(ok);
      if (ok) await read();
    },
  };
  const go = (path: string) => () => router.push(path as never);
  return (
    <SubScreen title="Sources and security" back="/">
      <Card>
        <NavRow icon="help" title="How this app works" sub="Step by step, in plain words" onPress={go("/how-it-works")} />
      </Card>
      <Text variant="title-lg" accessibilityRole="header">
        Data sources
      </Text>
      <Card>
        {smsSupported ? (
          <SourceRow
            title="Bank messages on this phone"
            sub={sms.perm ? "Reading new bank messages. One time codes and personal messages are ignored" : "Reads messages from bank senders only. One time codes and personal messages are ignored and never stored"}
            {...(sms.perm ? { badge: "On", badgeTone: "success" as const, actionLabel: "Read now", onAction: () => void sms.read() } : { actionLabel: "Allow", onAction: () => void sms.allow() })}
          />
        ) : (
          <SourceRow title="Android app" sub="Reads bank messages on your phone. Only bank senders are read" actionLabel="Install" onAction={go("/android-install")} />
        )}
        {sms.note ? <Text variant="body-sm" className="px-1 pb-2 text-on-surface-variant">{sms.note}</Text> : null}
        {SHORTCUT_ENABLED ? (
          <SourceRow title="iPhone Shortcut" sub="Forward bank messages from an iPhone. Kept encrypted until your devices collect them" actionLabel="Set up" onAction={go("/shortcut")} />
        ) : null}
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
