import qrcode from "qrcode-generator";
import { useMemo } from "react";
import Svg, { Path, Rect } from "react-native-svg";

/** A QR code drawn with SVG. The text never leaves the device. Always dark on white, so scanners can read it in dark mode too. */
export function QrCode({ text, size = 200, label }: { text: string; size?: number; label: string }) {
  const { count, d } = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount();
    let path = "";
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) path += `M${c + 4} ${r + 4}h1v1h-1z`;
    return { count: n, d: path };
  }, [text]);
  const box = count + 8;
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${box} ${box}`} accessibilityLabel={label} accessibilityRole="image">
      <Rect width={box} height={box} fill="#FFFFFF" />
      <Path d={d} fill="#000000" />
    </Svg>
  );
}
