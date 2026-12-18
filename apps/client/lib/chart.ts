/** Axis helpers for the money charts. All values are integer paise; nothing here uses float money. */

/** Round steps in paise: ₹10, ₹20, ₹25, ₹50, ₹100, ... and so on up by tens. */
const STEP_DIGITS = [10, 20, 25, 50];

/**
 * Gridline values for a chart whose tallest value is `peak` paise: 0 and up to `count` round steps,
 * the last one at or above the peak, so the tallest bar never touches the top of the chart.
 */
export function niceTicks(peak: number, count = 3): number[] {
  if (!Number.isInteger(peak) || peak < 0) throw new RangeError("peak must be integer paise");
  let mag = 100; // ₹1, times the step digits below gives ₹10 and up
  for (;;) {
    for (const d of STEP_DIGITS) {
      const step = d * mag;
      if (step * count >= peak) {
        const n = Math.max(1, Math.ceil(peak / step));
        return Array.from({ length: n + 1 }, (_, i) => i * step);
      }
    }
    mag *= 10;
  }
}

const RUPEE = 100;
const THOUSAND = 1_000 * RUPEE;
const LAKH = 100_000 * RUPEE;
const CRORE = 100 * LAKH;

/** One decimal at most, without a trailing .0: 15 tenths is "1.5", 20 tenths is "2". */
function tenths(value: number, unit: number): string {
  const t = Math.round((value * 10) / unit);
  return t % 10 === 0 ? String(t / 10) : `${Math.trunc(t / 10)}.${t % 10}`;
}

/** Short money for an axis: ₹0, ₹500, ₹2k, ₹2.5k, ₹1.5L, ₹2Cr. Never used for a value the user reads as exact. */
export function axisINR(paise: number): string {
  if (!Number.isInteger(paise) || paise < 0) throw new RangeError("money must be non-negative integer paise");
  if (paise >= CRORE) return `₹${tenths(paise, CRORE)}Cr`;
  if (paise >= LAKH) return `₹${tenths(paise, LAKH)}L`;
  if (paise >= THOUSAND) return `₹${tenths(paise, THOUSAND)}k`;
  return `₹${Math.round(paise / RUPEE)}`;
}

/** SVG path for a bar with rounded top corners and a square foot on the baseline. */
export function barPath(x: number, base: number, width: number, height: number, radius: number): string {
  const r = Math.max(0, Math.min(radius, width / 2, height));
  const top = base - height;
  return [
    `M${x} ${base}`,
    `V${top + r}`,
    `Q${x} ${top} ${x + r} ${top}`,
    `H${x + width - r}`,
    `Q${x + width} ${top} ${x + width} ${top + r}`,
    `V${base}`,
    "Z",
  ].join(" ");
}
