import { createContext, useCallback, useContext, useEffect, useRef, useState, type ComponentRef, type ReactNode } from "react";
import { Keyboard, Platform, ScrollView, type ScrollViewProps } from "react-native";

/** Anything on screen that can say where it is (a View). */
export interface Measurable {
  measureInWindow(callback: (x: number, y: number, width: number, height: number) => void): void;
}

/** Tells the scroll area which field has the focus, so it can bring that field above the keyboard. */
const Focus = createContext<((field: Measurable | null) => void) | null>(null);
export const useFieldFocus = (): ((field: Measurable | null) => void) | null => useContext(Focus);

/**
 * A scroll area that keeps the focused field visible above the on-screen keyboard.
 *
 * On Android 15 and later the window no longer moves for the keyboard, so a field near the bottom (a file
 * password, a sign in password) stayed hidden behind it. This adds the keyboard height as space under the content
 * and scrolls just enough to show the focused field. The web build has no on-screen keyboard and is unchanged.
 */
export function KeyboardScroll({ children, contentContainerStyle, onScroll, ...rest }: ScrollViewProps & { children: ReactNode }) {
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const offset = useRef(0);
  const keyboardTop = useRef<number | null>(null);
  const focused = useRef<Measurable | null>(null);
  const [space, setSpace] = useState(0);

  const reveal = useCallback(() => {
    const field = focused.current;
    const top = keyboardTop.current;
    if (!field || top === null) return;
    field.measureInWindow((_x: number, y: number, _w: number, h: number) => {
      const over = y + h + 24 - top;
      if (over > 0) scroll.current?.scrollTo({ y: offset.current + over, animated: true });
    });
  }, []);

  useEffect(() => {
    if (Platform.OS === "web") return undefined;
    const show = Keyboard.addListener("keyboardDidShow", (e) => {
      keyboardTop.current = e.endCoordinates.screenY;
      setSpace(e.endCoordinates.height);
      setTimeout(reveal, 80);
    });
    const hide = Keyboard.addListener("keyboardDidHide", () => {
      keyboardTop.current = null;
      setSpace(0);
    });
    return () => {
      show.remove();
      hide.remove();
    };
  }, [reveal]);

  const onFocus = useCallback(
    (field: Measurable | null) => {
      focused.current = field;
      setTimeout(reveal, 120);
    },
    [reveal],
  );

  return (
    <Focus.Provider value={onFocus}>
      <ScrollView
        ref={scroll}
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={32}
        onScroll={(e) => {
          offset.current = e.nativeEvent.contentOffset.y;
          onScroll?.(e);
        }}
        contentContainerStyle={[contentContainerStyle, { paddingBottom: space > 0 ? space + 16 : undefined }]}
        {...rest}
      >
        {children}
      </ScrollView>
    </Focus.Provider>
  );
}
