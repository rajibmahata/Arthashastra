import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import { useAuth } from "../lib/auth-context";
import { biometrics } from "../lib/biometrics";
import { useView } from "../lib/device";
import { NO_MEMORY, offerDue, opened, readMemory, refused, type OfferMemory } from "../lib/fingerprint-offer";
import { kv } from "../lib/kv";
import { claimPopup, freePopup } from "../lib/popup";
import { PrimaryButton, SecondaryButton } from "./Buttons";
import { Sheet } from "./Chrome";
import { FormError } from "./Screen";
import { IconTile } from "./ScreenParts";
import { TickLine } from "./SetupParts";
import { Text } from "./Text";

/** Let Home be seen first. */
const SHOW_AFTER_MS = 1_200;

/** Sessions already counted as an open: the tabs are drawn again each time someone comes back to them. */
const counted = new WeakSet<object>();

export function FingerprintPanel({ busy, failed, onYes, onNo }: { busy: boolean; failed: boolean; onYes: () => void; onNo: () => void }) {
  return (
    <>
      <View className="flex-row items-center gap-3">
        <IconTile icon="fingerprint" tone="teal" size={56} />
        <Text variant="body-md" className="flex-1 text-on-surface-variant">
          Open the app with your fingerprint or face. No password to type each time.
        </Text>
      </View>
      <TickLine text="Your fingerprint never leaves this phone" />
      <TickLine text="Your password still works" />
      <TickLine text="Every 30 days we ask for your password and a code from your authenticator, to be sure it is you" />
      <FormError message={failed ? "It was not turned on. Try again, or do it later under Password and sessions" : null} />
      <PrimaryButton large label="Turn it on" icon="fingerprint" loading={busy} onPress={onYes} />
      <SecondaryButton large label="Not now" onPress={onNo} />
    </>
  );
}

/** Offers the fingerprint once the bank messages are read, or after a few opens. Never shown where there is no sensor. */
export function FingerprintOffer() {
  const { session } = useAuth();
  const email = session?.vault.email;
  const { data: hasPayments } = useView((db) => db.all("SELECT 1 FROM transactions WHERE deleted = 0 LIMIT 1").length > 0);
  const [memory, setMemory] = useState<OfferMemory>(NO_MEMORY);
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const key = `arthashastra.fingerprint.offer.${email ?? ""}`;

  const keep = useCallback(
    async (m: OfferMemory) => {
      setMemory(m);
      await kv.set(key, JSON.stringify(m)).catch(() => undefined);
    },
    [key],
  );

  useEffect(() => {
    if (!session || !email || hasPayments === null) return;
    let gone = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    void (async () => {
      const [possible, on] = await Promise.all([biometrics.supported(), biometrics.enabled(email)]);
      if (!possible || on || gone) return;
      let m = readMemory(await kv.get(key));
      if (!counted.has(session)) {
        counted.add(session);
        m = opened(m);
      }
      await keep(m);
      if (!gone && offerDue(m, { possible, on, hasPayments })) timer = setTimeout(() => claimPopup("fingerprint") && setShow(true), SHOW_AFTER_MS);
    })().catch(() => undefined);
    return () => {
      gone = true;
      if (timer) clearTimeout(timer);
      freePopup("fingerprint");
    };
  }, [session, email, hasPayments, key, keep]);

  if (!session || !email) return null;
  const close = (): void => {
    setShow(false);
    freePopup("fingerprint");
  };
  const no = (): void => {
    close();
    void keep(refused(memory));
  };
  const yes = async (): Promise<void> => {
    setBusy(true);
    setFailed(false);
    const on = await biometrics.enable(email, session.dk).catch(() => false);
    setBusy(false);
    if (on) close();
    else setFailed(true);
  };
  return (
    <Sheet visible={show} title="Skip the password next time?" onClose={no}>
      <FingerprintPanel busy={busy} failed={failed} onYes={() => void yes()} onNo={no} />
    </Sheet>
  );
}
