import { useRouter } from "expo-router";
import { useRef, useState } from "react";
import { Pressable, View } from "react-native";
import {
  answer,
  SUGGESTIONS,
  type ChatAnswer,
} from "@arthashastra/core/src/chat/index";
import {
  Card,
  ChatBubble,
  HeroChip,
  IconTile,
  type TileTone,
  type IconName,
  Icon,
  TabScreen,
  Text,
  TextField,
} from "../../components";
import { categoryLook } from "../../lib/categoryIcon";
import { useDevice } from "../../lib/device";

const TILES: { icon: IconName; tone: TileTone }[] = [
  { icon: "restaurant", tone: "warning" },
  { icon: "event_repeat", tone: "teal" },
  { icon: "trending_up", tone: "alert" },
  { icon: "savings", tone: "success" },
];

type Turn =
  | { id: number; from: "user"; text: string }
  | { id: number; from: "agent"; text: string; a?: ChatAnswer };

/** S6: ask about your own money. Answers are worked out on this device from your transactions, with no model, and every number comes from a query. */
export default function Ask() {
  const router = useRouter();
  const device = useDevice();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const next = useRef(1);

  const ask = (question: string): void => {
    const q = question.trim();
    if (!q || !device.db) return;
    const user: Turn = { id: next.current++, from: "user", text: q };
    let reply: Turn;
    try {
      const a = answer(device.db, q, device.now());
      reply = { id: next.current++, from: "agent", text: a.text, a };
    } catch {
      reply = {
        id: next.current++,
        from: "agent",
        text: "I could not read your data just now. Try again in a moment.",
      };
    }
    setTurns((t) => [...t, user, reply]);
    setDraft("");
  };

  return (
    <TabScreen title="Ask">
      <View className="gap-3 overflow-hidden rounded-xl bg-primary-container p-5">
        <View className="flex-row items-center gap-3">
          <IconTile icon="auto_awesome" tone="teal" size={40} />
          <View className="flex-1">
            <Text variant="title-lg" className="text-on-primary-container">
              Ask about your money
            </Text>
            <Text variant="body-sm" className="text-on-primary-container">
              Answers come from your own transactions on this device. Read only.
            </Text>
          </View>
        </View>
        <View className="flex-row flex-wrap gap-2">
          <HeroChip text="Stays on this device" />
          <HeroChip text="Every number comes from your data" />
        </View>
      </View>
      {turns.length === 0 ? (
        <View className="flex-row flex-wrap justify-between gap-y-3">
          {SUGGESTIONS.map((s, i) => (
            <Pressable key={s} accessibilityRole="button" onPress={() => ask(s)} className="min-h-[44px] w-[48.5%] gap-2 rounded-lg bg-surface-container-lowest p-3 active:opacity-90">
              <IconTile icon={TILES[i % TILES.length]!.icon} tone={TILES[i % TILES.length]!.tone} size={32} />
              <Text variant="label-lg" className="text-on-surface">
                {s}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : (
        <>
          <View className="gap-3">
            {turns.map((t) => (
              <View key={t.id} className="gap-2">
                <ChatBubble from={t.from} text={t.text} />
                {t.from === "agent" && t.a && t.a.transactions.length > 0 ? (
                  <Card>
                    <Text
                      variant="label-md"
                      className="text-on-surface-variant"
                    >
                      From your transactions
                    </Text>
                    {t.a.transactions.map((x) => (
                      <Pressable
                        key={x.id}
                        accessibilityRole="link"
                        accessibilityLabel={`Open ${x.payee}`}
                        onPress={() =>
                          router.push({
                            pathname: "/transaction",
                            params: { id: x.id, from: "/ask" },
                          })
                        }
                        className="min-h-[44px] flex-row items-center justify-between py-2"
                      >
                        <View className="mr-3">
                          <IconTile icon={categoryLook(x.payee).icon} tone={categoryLook(x.payee).tone} size={32} />
                        </View>
                        <Text
                          variant="body-md"
                          className="flex-1 text-on-surface"
                        >
                          {x.payee}
                        </Text>
                        <Icon name="chevron_right" size={20} />
                      </Pressable>
                    ))}
                  </Card>
                ) : null}
              </View>
            ))}
          </View>
          <View className="mt-1 flex-row flex-wrap gap-2">
            {SUGGESTIONS.map((s) => (
              <Pressable
                key={s}
                accessibilityRole="button"
                onPress={() => ask(s)}
                className="min-h-[44px] justify-center rounded-full bg-surface-container-high px-4"
              >
                <Text variant="label-md" className="text-primary">
                  {s}
                </Text>
              </Pressable>
            ))}
          </View>
        </>
      )}
      <View className="flex-row items-end gap-2">
        <View className="flex-1">
          <TextField
            label="Your question"
            value={draft}
            onChangeText={setDraft}
            placeholder="How much did I spend on food?"
            onSubmit={() => ask(draft)}
          />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Send"
          onPress={() => ask(draft)}
          className="mb-[2px] h-12 w-12 items-center justify-center rounded-full bg-primary"
        >
          <Icon name="arrow_upward" tone="on-primary" />
        </Pressable>
      </View>
    </TabScreen>
  );
}
