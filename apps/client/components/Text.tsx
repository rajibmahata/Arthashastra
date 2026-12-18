import { Text as RNText, type TextProps } from "react-native";
import { textClass } from "../lib/textClass";
import { TYPE, fontName, type TypeStyleName } from "../design/tokens";

interface Props extends TextProps {
  variant?: TypeStyleName;
  /** Tailwind classes for colour and alignment, e.g. "text-on-surface-variant". */
  className?: string;
  /** Money and counts: equal-width digits so columns line up. */
  tabular?: boolean;
}

const px = (v: string) => Number(v.replace("px", ""));

export function Text({ variant = "body-md", tabular, style, className, ...rest }: Props) {
  const t = TYPE[variant];
  return (
    <RNText
      className={textClass(className)}
      style={[
        {
          fontFamily: fontName(t.fontFamily, t.fontWeight),
          fontSize: px(t.fontSize),
          lineHeight: px(t.lineHeight),
          letterSpacing: px(t.letterSpacing),
        },
        tabular ? { fontVariant: ["tabular-nums"] } : null,
        style,
      ]}
      {...rest}
    />
  );
}

/** An amount of money: Manrope for big totals, tabular digits always. */
export function Money({ text, variant = "title-md", className }: { text: string; variant?: TypeStyleName; className?: string }) {
  return (
    <Text variant={variant} tabular className={className}>
      {text}
    </Text>
  );
}
