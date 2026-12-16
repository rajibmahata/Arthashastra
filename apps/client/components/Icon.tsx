import Svg, { Path } from "react-native-svg";
import { ICONS, ICON_VIEWBOX, type IconName } from "../design/icons.generated";
import { useTheme } from "../design/theme";
import type { ColorToken } from "../design/tokens";

export type { IconName };

interface Props {
  name: IconName;
  size?: number;
  /** A colour token. Default on-surface-variant. */
  tone?: ColorToken;
  /** Say what the icon means for a screen reader. Leave out when the icon only decorates a label. */
  label?: string;
}

export function Icon({ name, size = 24, tone = "on-surface-variant", label }: Props) {
  const { color } = useTheme();
  return (
    <Svg
      width={size}
      height={size}
      viewBox={ICON_VIEWBOX}
      accessibilityLabel={label}
      accessible={label !== undefined}
      importantForAccessibility={label ? "yes" : "no-hide-descendants"}
    >
      <Path d={ICONS[name]} fill={color(tone)} />
    </Svg>
  );
}
