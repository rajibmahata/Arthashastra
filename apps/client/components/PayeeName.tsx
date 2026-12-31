import { useState } from "react";
import { Pressable, View } from "react-native";
import { labelPending } from "@arthashastra/core/src/agents/label";
import { MAX_PAYEE_NAME, paymentsToPayee, renamePayee } from "@arthashastra/core/src/agents/payee-name";
import { useAction } from "../lib/account";
import { useDevice, useView } from "../lib/device";
import { SecondaryButton } from "./Buttons";
import { TextField, ToggleRow } from "./Inputs";
import { FormError } from "./Screen";
import { InfoBanner } from "./Surfaces";
import { Text } from "./Text";

/** Change who a payment was to or from, for this payment or for every payment to the same payee. */
export function PayeeName({ t }: { t: { id: string; payee: string; payeeId: string | null; direction: "debit" | "credit" } }) {
  const device = useDevice();
  const { error, run } = useAction();
  const { data: count } = useView((db) => paymentsToPayee({ db }, t.id), [t.id]);
  const [typed, setTyped] = useState<string | null>(null);
  const [every, setEvery] = useState(true);
  const [note, setNote] = useState<string | null>(null);
  const others = t.payeeId ? (count ?? 1) - 1 : 0;
  const save = (): void =>
    void run(async () => {
      if (!device.env || typed === null) return;
      const all = t.payeeId !== null && every;
      await renamePayee(device.env, t.id, typed, all);
      // The new name can say what the payment was for. Without a connection it is labelled the next time the app opens.
      if (!all) await labelPending(device.env).catch(() => undefined);
      setTyped(null);
      setNote(all && others > 0 ? `Saved for this and ${others} other ${others === 1 ? "payment" : "payments"}` : "Name saved");
      device.refresh();
    });
  if (typed === null)
    return (
      <View className="gap-2">
        <Pressable accessibilityRole="button" onPress={() => { setNote(null); setTyped(t.payeeId ? t.payee : ""); }} className="min-h-[44px] justify-center self-start">
          <Text variant="label-lg" className="text-primary">
            {t.payeeId ? "Change the name" : t.direction === "credit" ? "Add who paid you" : "Add who you paid"}
          </Text>
        </Pressable>
        {note ? <InfoBanner tone="success" text={note} /> : null}
      </View>
    );
  return (
    <View className="gap-3">
      <TextField label="Name of the payee" value={typed} onChangeText={(v) => setTyped(v.slice(0, MAX_PAYEE_NAME))} placeholder="For example Apollo Pharmacy" autoComplete="off" onSubmit={save} />
      {others > 0 ? <ToggleRow icon="sync" title="Use it for every payment to them" sub={`This and ${others} other ${others === 1 ? "payment" : "payments"}, and new ones too`} value={every} onChange={setEvery} /> : null}
      <FormError message={error} />
      <View className="flex-row gap-3">
        <SecondaryButton label="Save name" disabled={!typed.trim()} onPress={save} />
        <SecondaryButton label="Cancel" onPress={() => setTyped(null)} />
      </View>
    </View>
  );
}
