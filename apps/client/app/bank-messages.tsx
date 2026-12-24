import { Redirect, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Linking } from "react-native";
import { runPipeline } from "@arthashastra/core/src/agents/pipeline";
import { DashboardReady, SMS_STOP, SmsAsk, SmsReading, SmsStopped, SubScreen, type SmsStop } from "../components";
import { useAuth } from "../lib/auth-context";
import { API_URL } from "../lib/config";
import { useDevice } from "../lib/device";
import { firstLook, type FirstLook } from "../lib/first-look";
import { PRIVACY_PATH } from "../lib/links";
import { notifier } from "../lib/notifier";
import { hasSmsPermission, importSms, requestSmsPermission, smsSupported } from "../lib/sms";
import { SMS_DISCLOSURE } from "../lib/sms-disclosure";
import { useOnReturn } from "../lib/use-on-return";

type Phase = "ask" | "reading" | "ready" | SmsStop;

/** Turning on bank messages, from the explanation to the finished dashboard. */
export default function BankMessages() {
  const router = useRouter();
  const device = useDevice();
  const email = useAuth().vault?.email;
  const [phase, setPhase] = useState<Phase>("ask");
  const [at, setAt] = useState<1 | 2 | 3>(1);
  const [look, setLook] = useState<FirstLook | null>(null);
  const reading = useRef(false);

  const read = async (): Promise<void> => {
    const { env, db } = device;
    if (!env || !db || !email || reading.current) return;
    reading.current = true;
    setAt(1);
    setPhase("reading");
    try {
      await importSms(env, email, device.now());
      setAt(2);
      await runPipeline(env, notifier, device.now());
      setAt(3);
      device.refresh();
      const found = firstLook(db);
      setLook(found);
      setPhase(found.payments > 0 ? "ready" : "none");
    } catch {
      setPhase("failed");
    } finally {
      reading.current = false;
    }
  };
  const agree = async (): Promise<void> => {
    const answer = await requestSmsPermission();
    if (answer === "granted") await read();
    else setPhase("refused");
  };
  // Allowed in the phone settings after a refusal: carry on without another tap.
  useOnReturn(() => {
    if (phase === "refused") void hasSmsPermission().then((ok) => ok && void read());
  });
  // Opened with the permission already given: there is nothing to ask.
  const opened = device.env !== null;
  useEffect(() => {
    if (opened) void hasSmsPermission().then((ok) => ok && void read());
  }, [opened]);

  if (!smsSupported) return <Redirect href="/android-install" />;
  const go = (path: string) => (): void => router.replace(path as never);
  const title = phase === "ask" ? SMS_DISCLOSURE.title : phase === "reading" ? "Reading your bank messages" : phase === "ready" ? "Your dashboard is ready" : SMS_STOP[phase].title;
  return (
    <SubScreen title={title} back="/">
      {phase === "ask" ? (
        <SmsAsk onAgree={() => void agree()} onDecline={go("/")} onPolicy={() => void Linking.openURL(`${API_URL}${PRIVACY_PATH}`)} />
      ) : phase === "reading" ? (
        <SmsReading at={at} />
      ) : phase === "ready" && look ? (
        <DashboardReady look={look} onOpen={go("/")} onAccounts={go("/accounts")} onAlerts={go("/notifications")} />
      ) : phase === "ready" ? null : (
        <SmsStopped why={phase} onStatement={go("/upload?kind=any&guide=1")} onAgain={() => (phase === "failed" ? void read() : setPhase("ask"))} onCash={go("/cash")} onSettings={() => void Linking.openSettings()} />
      )}
    </SubScreen>
  );
}
