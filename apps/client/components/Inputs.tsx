import { useRef, useState, type ComponentRef } from "react";
import { Pressable, TextInput, View } from "react-native";
import { useTheme } from "../design/theme";
import { Icon, type IconName } from "./Icon";
import { useFieldFocus } from "./KeyboardScroll";
import { Text } from "./Text";

interface FieldProps {
  label: string;
  value: string;
  onChangeText: (v: string) => void;
  icon?: IconName;
  placeholder?: string;
  secure?: boolean;
  error?: string;
  keyboardType?: "default" | "email-address" | "number-pad" | "decimal-pad" | "phone-pad";
  autoComplete?: "email" | "current-password" | "new-password" | "one-time-code" | "off";
  multiline?: boolean;
  onSubmit?: () => void;
  mono?: boolean;
  /** A big centred box for one time codes. */
  big?: boolean;
  /** Ready to type as soon as it appears, for a field opened by a tap. */
  autoFocus?: boolean;
}

export function TextField({ label, value, onChangeText, icon, placeholder, secure, error, keyboardType, autoComplete, multiline, onSubmit, mono, big, autoFocus }: FieldProps) {
  const { color } = useTheme();
  const [hidden, setHidden] = useState(!!secure);
  const [focused, setFocused] = useState(false);
  const box = useRef<ComponentRef<typeof View>>(null);
  const focus = useFieldFocus();
  return (
    <View className="gap-1" ref={box}>
      <Text variant="label-md" className="text-on-surface-variant">
        {label}
      </Text>
      <View className={`flex-row items-center gap-2 rounded-lg border-[1.5px] bg-surface-container-lowest px-3 ${big ? "min-h-[64px]" : "min-h-[52px]"} ${error ? "border-error" : focused ? "border-primary" : "border-outline-variant"}`}>
        {icon ? <Icon name={icon} size={20} /> : null}
        <TextInput
          accessibilityLabel={label}
          autoFocus={autoFocus}
          onFocus={() => {
            setFocused(true);
            focus?.(box.current);
          }}
          onBlur={() => setFocused(false)}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={color("outline")}
          secureTextEntry={hidden}
          keyboardType={keyboardType ?? "default"}
          autoComplete={autoComplete ?? "off"}
          autoCapitalize="none"
          autoCorrect={false}
          multiline={multiline}
          numberOfLines={multiline ? 4 : 1}
          onSubmitEditing={onSubmit}
          className={`flex-1 py-2 text-on-surface ${big ? "text-center" : ""}`}
          style={{ fontFamily: mono || big ? "FragmentMono_400Regular" : "InstrumentSans_400Regular", fontSize: big ? 28 : 16, ...(big ? { letterSpacing: 8 } : {}), ...(multiline ? { minHeight: 96, textAlignVertical: "top" } : {}) }}
        />
        {secure ? (
          <Pressable accessibilityRole="button" accessibilityLabel={hidden ? "Show password" : "Hide password"} onPress={() => setHidden((h) => !h)} className="h-11 w-11 items-center justify-center">
            <Icon name={hidden ? "visibility" : "visibility_off"} size={20} />
          </Pressable>
        ) : null}
      </View>
      {error ? (
        <Text variant="body-sm" className="text-error">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

export function SearchField({ value, onChangeText, placeholder = "Search merchants, amounts or notes" }: { value: string; onChangeText: (v: string) => void; placeholder?: string }) {
  const { color } = useTheme();
  return (
    <View className="min-h-[48px] flex-row items-center gap-2 rounded-full bg-surface-container-low px-4">
      <Icon name="search" size={20} />
      <TextInput
        accessibilityLabel="Search"
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={color("outline")}
        className="flex-1 py-2 text-on-surface"
        style={{ fontFamily: "InstrumentSans_400Regular", fontSize: 14 }}
      />
    </View>
  );
}

export function FilterChips<T extends string>({ options, selected, onSelect }: { options: readonly { id: T; label: string }[]; selected: T; onSelect: (id: T) => void }) {
  return (
    <View accessibilityRole="radiogroup" className="flex-row flex-wrap gap-2">
      {options.map((o) => {
        const on = o.id === selected;
        return (
          <Pressable
            key={o.id}
            accessibilityRole="radio"
            accessibilityLabel={o.label}
            aria-checked={on}
            accessibilityState={{ checked: on }}
            onPress={() => onSelect(o.id)}
            className={`min-h-[44px] justify-center rounded-full px-4 ${on ? "bg-primary" : "bg-surface-container-high"}`}
          >
            <Text variant="label-lg" className={on ? "text-on-primary" : "text-on-surface-variant"}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function SegmentedToggle<T extends string>({ options, value, onChange }: { options: readonly { id: T; label: string }[]; value: T; onChange: (id: T) => void }) {
  return (
    <View accessibilityRole="radiogroup" className="flex-row rounded-full bg-surface-container-high p-1">
      {options.map((o) => {
        const on = o.id === value;
        return (
          <Pressable key={o.id} accessibilityRole="radio" aria-checked={on} accessibilityState={{ checked: on }} onPress={() => onChange(o.id)} className={`min-h-[44px] flex-1 items-center justify-center rounded-full ${on ? "bg-surface-container-lowest" : ""}`}>
            <Text variant="label-lg" className={on ? "text-primary" : "text-on-surface-variant"}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function ToggleRow({ icon, title, sub, value, onChange }: { icon: IconName; title: string; sub?: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <Pressable accessibilityRole="switch" accessibilityLabel={title} aria-checked={value} accessibilityState={{ checked: value }} onPress={() => onChange(!value)} className="min-h-[56px] flex-row items-center gap-3 py-2">
      <Icon name={icon} />
      <View className="flex-1">
        <Text variant="title-md">{title}</Text>
        {sub ? (
          <Text variant="body-sm" className="text-on-surface-variant">
            {sub}
          </Text>
        ) : null}
      </View>
      <View className={`h-7 w-12 justify-center rounded-full px-1 ${value ? "bg-primary" : "bg-outline-variant"}`}>
        <View className={`h-5 w-5 rounded-full bg-surface-container-lowest ${value ? "self-end" : "self-start"}`} />
      </View>
    </Pressable>
  );
}
