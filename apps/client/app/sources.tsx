import Constants from "expo-constants";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Linking, View } from "react-native";
import { Card, GroupLabel, Hero, HeroChip, InfoBanner, NavRow, PrimaryButton, SecondaryButton, SourceRow, SubScreen, Text } from "../components";
import { useAuth } from "../lib/auth-context";
import { API_URL, SHORTCUT_ENABLED } from "../lib/config";
import { useDevice } from "../lib/device";
import { PRIVACY_PATH } from "../lib/links";
import { SMS_DISCLOSURE, SMS_REFUSED, type SmsAnswer } from "../lib/sms-disclosure";
import { hasSmsPermission, importSms, requestSmsPermission, rereadAllSms, smsSupported } from "../lib/sms";
import { SYNC_WORDS } from "../lib/sync-words";
import { openingTick } from "../lib/tick";
import { useOnReturn } from "../lib/use-on-return";

/** Sources and security (Stitch sources_security). Uploads arrive in the next step; everything about the account is here. */
export default function Sources() {
  const router = useRouter();
  const auth = useAuth();
  const device = useDevice();
  const [perm, setPerm] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [refused, setRefused] = useState<SmsAnswer | null>(null);
  // Also after coming back from the phone settings, where the permission can be given or taken away.
  useOnReturn(() => void hasSmsPermission().then(setPerm));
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
  /** Read the last 90 days again with the current reader: what was missed is added, nothing is recorded twice (CR-045). */
  const reread = async () => {
    if (!device.env || !auth.vault || busy) return;
    setBusy(true);
    setNote("Reading the last 90 days of bank messages again");
    try {
      const r = await rereadAllSms(device.env, auth.vault.email, device.now());
      await openingTick(device.env, auth.vault.email, device.now);
      device.refresh();
      setNote(
        r
          ? `${r.read} messages read again: ${r.created + r.merged} new transactions, ${r.updated} made more complete, ${r.known} already right${r.failed > 0 ? `, ${r.failed} still could not be read` : ""}`
          : "Messages are not allowed yet",
      );
    } catch {
      setNote("Could not read messages again. Check your connection and try again");
    } finally {
      setBusy(false);
    }
  };
  const sms = {
    perm,
    note,
    read,
    reread,
    allow: async () => {
      setAsking(false);
      const answer = await requestSmsPermission();
      setRefused(answer);
      setPerm(answer === "granted");
      if (answer === "granted") await read();
    },
  };
  const go = (path: string) => () => router.push(path as never);
  return (
    <SubScreen title="Sources and security" back="/">
      <Hero label="Your data" value={SYNC_WORDS[device.sync]} sub={auth.vault?.email}>
        <View className="flex-row flex-wrap gap-2">
          <HeroChip text="Encrypted on this device" />
          {auth.session?.role === "admin" ? <HeroChip text="Owner and admin" /> : null}
        </View>
      </Hero>
      <GroupLabel text="Data sources" />
      <Card>
        {smsSupported ? (
          <SourceRow
            title="Bank messages on this phone" icon="sms"
            sub={sms.perm ? "Reading new bank messages. One time codes and personal messages are ignored" : "Reads messages from bank senders only. One time codes and personal messages are ignored and never stored"}
            {...(sms.perm ? { badge: "On", badgeTone: "success" as const, actionLabel: "Read now", onAction: () => void sms.read() } : { actionLabel: "Allow", onAction: () => setAsking(true) })}
          />
        ) : (
          <SourceRow title="Android app" icon="smartphone" sub="Reads bank messages on your phone. Only bank senders are read" actionLabel="Install" onAction={go("/android-install")} />
        )}
        {asking && !sms.perm ? (
          <View className="gap-3 px-1 pb-3">
            <Text variant="title-md">{SMS_DISCLOSURE.title}</Text>
            {SMS_DISCLOSURE.points.map((p) => (
              <Text key={p} variant="body-md" className="text-on-surface-variant">
                {p}
              </Text>
            ))}
            <SecondaryButton label={SMS_DISCLOSURE.policy} onPress={() => void Linking.openURL(`${API_URL}${PRIVACY_PATH}`)} />
            <PrimaryButton label={SMS_DISCLOSURE.agree} onPress={() => void sms.allow()} />
            <SecondaryButton label={SMS_DISCLOSURE.decline} onPress={() => setAsking(false)} />
          </View>
        ) : null}
        {refused && refused !== "granted" && !sms.perm && !asking ? (
          <View className="gap-3 pb-3">
            <InfoBanner tone="warning" text={SMS_REFUSED[refused]} />
            {refused === "blocked" ? <SecondaryButton label="Open phone settings" onPress={() => void Linking.openSettings()} /> : null}
          </View>
        ) : null}
        {sms.perm && smsSupported ? (
          <View className="self-start px-1 pb-2">
            <SecondaryButton label="Read all messages again" icon="refresh" loading={busy} onPress={() => void sms.reread()} />
          </View>
        ) : null}
        {sms.note ? <Text variant="body-sm" className="px-1 pb-2 text-on-surface-variant">{sms.note}</Text> : null}
        {SHORTCUT_ENABLED ? (
          <SourceRow title="iPhone Shortcut" icon="smartphone" sub="Forward bank messages from an iPhone. Kept encrypted until your devices collect them" actionLabel="Set up" onAction={go("/shortcut")} />
        ) : null}
        <SourceRow title="Any file" icon="upload_file" sub="Not sure what it is? Choose the file, and the app finds out" actionLabel="Upload" onAction={go("/upload?kind=any")} />
        <SourceRow title="Bank or card statement" icon="account_balance" sub="PDF, Excel, CSV, text, HTML, ODS or ZIP. The password is asked, never saved" actionLabel="Upload" onAction={go("/upload?kind=statement")} />
        <SourceRow title="CAS (mutual funds and demat)" icon="donut_large" tone="success" sub="Upload your consolidated statement" actionLabel="Upload" onAction={go("/upload?kind=cas")} />
        <SourceRow title="Your own payment list" icon="receipt_long" tone="teal" sub="An expense sheet with a date, what it was and an amount" actionLabel="Import" onAction={go("/upload?kind=payments")} />
        <SourceRow title="Excel tracker" icon="table_view" tone="brown" sub="FD, PPF, EPF, insurance and loans" actionLabel="Import" onAction={go("/upload?kind=excel")} />
      </Card>
      <GroupLabel text="Account and security" />
      <Card>
        <NavRow icon="help" tone="neutral" title="How this app works" sub="Step by step, in plain words" onPress={go("/how-it-works")} />
        <NavRow icon="account_balance" title="Accounts and UPI IDs" sub="Which accounts are yours" onPress={go("/accounts")} />
        <NavRow icon="sell" tone="warning" title="Categories and rules" sub="Rules you made, and the categories" onPress={go("/rules")} />
        <NavRow icon="notifications" tone="alert" title="Notifications" sub="Which alerts to be told about" onPress={go("/notifications")} />
        <NavRow icon="fact_check" tone="success" title="Validation status" sub="What did not match the bank" onPress={go("/validation")} />
        <NavRow icon="devices" title="Devices and sync" sub={SYNC_WORDS[device.sync]} onPress={go("/devices")} />
        <NavRow icon="shield_lock" title="Security" sub="Sessions, password, lock" onPress={go("/security")} />
        <NavRow icon="backup" tone="brown" title="Export and backup" sub="CSV of your transactions, encrypted backup file" onPress={go("/backup")} />
        {auth.session?.role === "admin" ? <NavRow icon="admin_panel_settings" tone="neutral" title="Admin panel" sub="Recovery requests and users" onPress={go("/admin")} /> : null}
        <NavRow icon="shield_lock" tone="neutral" title="Privacy policy" sub="What is read, stored and sent" onPress={() => void Linking.openURL(`${API_URL}${PRIVACY_PATH}`)} />
        <NavRow icon="delete_forever" danger title="Delete account" sub="Removes your account and wipes this device" onPress={go("/delete-account")} />
      </Card>
      <Text variant="body-sm" className="text-center text-on-surface-variant">
        Arthashastra {Constants.expoConfig?.version ?? ""}
      </Text>
    </SubScreen>
  );
}
