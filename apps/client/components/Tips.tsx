import { useEffect, useRef, useState, type ComponentRef } from "react";
import { Pressable, View } from "react-native";
import { useAuth } from "../lib/auth-context";
import { kv } from "../lib/kv";
import { nextTip, TIPS, tipsKey, type TipPage } from "../lib/tips";
import { useReveal } from "./KeyboardScroll";
import { Text } from "./Text";

export interface TipTour {
  page: TipPage;
  at: number | null;
  there: readonly boolean[];
  next: () => void;
  skip: () => void;
}

/** The tips of one page, one at a time, until they are read or skipped. `there` says which parts are on the page. */
export function useTips(page: TipPage, there: readonly boolean[]): TipTour {
  const { vault } = useAuth();
  const email = vault?.email ?? "";
  const [at, setAt] = useState<number | null>(null);
  const key = there.join();
  useEffect(() => {
    if (!email || !there.some(Boolean)) return undefined;
    let gone = false;
    void kv
      .get(tipsKey(email, page))
      .then((seen) => {
        if (!gone && seen !== "seen") setAt((now) => now ?? nextTip(-1, there));
      })
      .catch(() => undefined);
    return () => {
      gone = true;
    };
    // `key` is the content of `there`.
  }, [email, page, key]);
  const skip = (): void => {
    setAt(null);
    void kv.set(tipsKey(email, page), "seen").catch(() => undefined);
  };
  const next = (): void => {
    const n = at === null ? null : nextTip(at, there);
    if (n === null) skip();
    else setAt(n);
  };
  return { page, at, there, next, skip };
}

/** A bubble that points up at the part it explains. Draw it right under that part. */
export function Tip({ tour, n }: { tour: TipTour; n: number }) {
  const box = useRef<ComponentRef<typeof View>>(null);
  const reveal = useReveal();
  const on = tour.at === n;
  const first = nextTip(-1, tour.there) === n;
  useEffect(() => {
    if (!on || first) return undefined;
    const timer = setTimeout(() => reveal?.(box.current), 60); // after it has been laid out
    return () => clearTimeout(timer);
  }, [on, first, reveal]);
  if (!on) return null;
  const tip = TIPS[tour.page][n]!;
  const shown = tour.there.filter(Boolean).length;
  const place = tour.there.slice(0, n + 1).filter(Boolean).length;
  const last = nextTip(n, tour.there) === null;
  return (
    <View ref={box} className="-mt-1">
      <View style={{ width: 16, height: 16, marginLeft: 28, marginBottom: -8, transform: [{ rotate: "45deg" }] }} className="bg-inverse-surface" />
      <View accessibilityLiveRegion="polite" className="gap-1 rounded-lg bg-inverse-surface p-4">
        <Text variant="title-md" className="text-inverse-on-surface">
          {tip.title}
        </Text>
        <Text variant="body-md" className="text-inverse-on-surface">
          {tip.text}
        </Text>
        <View className="flex-row items-center justify-between">
          <Text variant="label-md" className="text-inverse-on-surface">
            {shown > 1 ? `Tip ${place} of ${shown}` : ""}
          </Text>
          <View className="flex-row gap-2">
            {last ? null : (
              <Pressable accessibilityRole="button" onPress={tour.skip} className="min-h-[44px] justify-center px-3">
                <Text variant="label-lg" className="text-inverse-primary">
                  Skip tips
                </Text>
              </Pressable>
            )}
            <Pressable accessibilityRole="button" onPress={tour.next} className="min-h-[44px] justify-center rounded-full bg-inverse-primary px-5">
              <Text variant="label-lg" className="text-inverse-surface">
                {last ? "Got it" : "Next"}
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
    </View>
  );
}
