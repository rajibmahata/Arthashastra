// The pieces of the Accounts page (CR-086): a detail you tap and edit where it stands, and the ways to ask a bank for a balance.
import { useState } from "react";
import { Linking, Platform, Pressable, View } from "react-native";
import { BANKS_CHECKED, wayLink, type BalanceWay, type BalanceWayKind, type BankContact } from "@arthashastra/core/src/banks";
import { useAction } from "../lib/account";
import { formatDay } from "../lib/format";
import { PrimaryButton, SecondaryButton } from "./Buttons";
import { Icon, type IconName } from "./Icon";
import { TextField } from "./Inputs";
import { IconTile } from "./ScreenParts";
import { FormError } from "./Screen";
import { Text } from "./Text";

/** One detail. A tap turns it into a field with Save and Cancel. Whatever `save` throws is said under the field. */
export function EditTile({ label, shown, value, field = label, placeholder, number, wide, onSave, onRemove }: {
  label: string;
  /** What is seen before the tap. */
  shown: string;
  /** What is in the field after it. */
  value: string;
  /** The name of the field, when the label alone is not enough. */
  field?: string;
  placeholder?: string;
  number?: "digits" | "money";
  wide?: boolean;
  onSave: (typed: string) => Promise<void>;
  onRemove?: () => Promise<void>;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const { busy, error, setError, run } = useAction();
  const close = (): void => {
    setTyped(null);
    setError(null);
  };
  const finish = async (work: () => Promise<void>): Promise<void> => {
    if (await run(work)) setTyped(null);
  };
  if (typed === null)
    return (
      <Pressable accessibilityRole="button" accessibilityHint="Change it" onPress={() => setTyped(value)} className={`min-h-[60px] flex-row items-center gap-2 rounded-md bg-surface-container-low px-3 py-2 active:bg-surface-container-high ${wide ? "w-full" : "min-w-[46%] flex-1"}`}>
        <View className="flex-1">
          <Text variant="label-md" className="text-on-surface-variant">
            {label}
          </Text>
          <Text variant="body-md" numberOfLines={2}>
            {shown}
          </Text>
        </View>
        <Icon name="edit" size={16} />
      </Pressable>
    );
  return (
    <View className="w-full gap-3 rounded-md bg-surface-container-low p-3">
      <TextField
        autoFocus
        label={field}
        value={typed}
        onChangeText={(v) => setTyped(number === "digits" ? v.replace(/\D/g, "").slice(0, 4) : v)}
        placeholder={placeholder}
        keyboardType={number === "digits" ? "number-pad" : number === "money" ? "decimal-pad" : "default"}
        onSubmit={() => void finish(() => onSave(typed))}
        error={error ?? undefined}
      />
      <View className="flex-row flex-wrap gap-2">
        <PrimaryButton label="Save" loading={busy} onPress={() => void finish(() => onSave(typed))} />
        <SecondaryButton label="Cancel" onPress={close} />
        {onRemove ? <SecondaryButton label="Remove" icon="delete" onPress={() => void finish(onRemove)} /> : null}
      </View>
    </View>
  );
}

const WAY: Record<BalanceWayKind, { icon: IconName; title: string; text: string }> = {
  missed_call: { icon: "call_missed", title: "Give a missed call", text: "The call ends by itself and the bank sends the balance by SMS" },
  voice: { icon: "call", title: "Call and listen", text: "The bank reads out the balance. Type it here after the call" },
  sms: { icon: "sms", title: "Send an SMS", text: "The bank replies with the balance. Your usual SMS charge applies" },
};

/** How to get the balance from this bank: the numbers it prints on its own website, or the way to its page. */
export function BalanceWays({ bank, readsReply, onAsk, onType }: { bank: BankContact | null; /** This phone reads bank messages. */ readsReply: boolean; onAsk: () => void; onType: () => void }) {
  const { error, setError, run } = useAction();
  const open = (way: BalanceWay): void =>
    void run(async () => {
      try {
        await Linking.openURL(wayLink(way));
      } catch {
        return void setError(`This device cannot open it. Use ${way.number} on your phone`);
      }
      if (way.kind !== "voice") onAsk();
    });
  const byMessage = bank?.ways.some((w) => w.kind !== "voice") ?? false;
  return (
    <View className="gap-3">
      {bank?.ways.map((w) => (
        <Pressable key={w.number} accessibilityRole="button" onPress={() => open(w)} className="flex-row items-center gap-3 rounded-lg bg-surface-container-low p-4 active:bg-surface-container-high">
          <IconTile icon={WAY[w.kind].icon} tone="teal" />
          <View className="flex-1">
            <Text variant="title-md">{WAY[w.kind].title}</Text>
            <Text variant="title-lg" tabular className="text-primary">
              {w.number}
            </Text>
            <Text variant="body-sm" className="text-on-surface-variant">
              {WAY[w.kind].text}
            </Text>
          </View>
          <Icon name="chevron_right" size={20} />
        </Pressable>
      ))}
      <FormError message={error} />
      {bank && bank.ways.length > 0 ? (
        <Text variant="body-md">Use the mobile number that your bank has for this account{Platform.OS === "web" ? ", from your phone" : ""}.</Text>
      ) : (
        <Text variant="body-md">
          {bank ? `We could not confirm a balance number on the ${bank.name} website, so none is shown.` : "This bank is not on our list yet. Look on the back of your card, in the app of your bank or on its website."}
        </Text>
      )}
      {bank?.note ? <Text variant="body-md">{bank.note}</Text> : null}
      {byMessage && !readsReply ? <Text variant="body-md">The app does not read messages on this device, so type the balance when it comes.</Text> : null}
      {bank?.abroad ? <Text variant="body-md">This app counts in rupees. Type the balance in rupees.</Text> : null}
      {bank ? <SecondaryButton label={`Open the ${bank.name} page`} icon="open_in_new" onPress={() => void run(() => Linking.openURL(bank.page).then(() => undefined))} /> : null}
      <SecondaryButton label="Type the balance" icon="edit" onPress={onType} />
      <View className="flex-row items-start gap-2">
        <Icon name="verified_user" size={18} />
        <Text variant="body-sm" className="flex-1 text-on-surface-variant">
          {bank && bank.ways.length > 0 ? `Number taken from the website of the bank on ${formatDay(BANKS_CHECKED, true)}. ` : ""}Do not trust a bank number from a search result or a message. A bank never asks for your PIN, password or OTP.
        </Text>
      </View>
    </View>
  );
}
