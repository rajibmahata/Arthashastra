import { Pressable, View } from "react-native";
import { markIsPayment, markNotPayment } from "@arthashastra/core/src/agents/not-payment";
import { useAction } from "../lib/account";
import { useDevice } from "../lib/device";
import { TickBox } from "./Rows";
import { FormError } from "./Screen";
import { Text } from "./Text";

/** Tick a message that only tells about a payment, such as an autopay alert. It stays in Activity and counts nowhere. */
export function NotPayment({ id, on, onChange }: { id: string; on: boolean; onChange?: () => void }) {
  const { db, engine, refresh } = useDevice();
  const { error, run } = useAction();
  const toggle = (): void =>
    void run(async () => {
      if (!db || !engine) return;
      await (on ? markIsPayment : markNotPayment)({ db, engine }, id);
      onChange?.();
      refresh();
    });
  return (
    <>
      <Pressable accessibilityRole="checkbox" accessibilityLabel="Not a payment" aria-checked={on} onPress={toggle} className="min-h-[56px] flex-row items-center gap-3 rounded-lg bg-surface-container-low px-4 py-3">
        <TickBox on={on} />
        <View className="flex-1">
          <Text variant="title-md">Not a payment</Text>
          <Text variant="body-sm" className="text-on-surface-variant">
            {on ? "Only a message. It is not an expense, not income and in no category" : "For a message that only tells about a payment, like an autopay alert"}
          </Text>
        </View>
      </Pressable>
      <FormError message={error} />
    </>
  );
}
