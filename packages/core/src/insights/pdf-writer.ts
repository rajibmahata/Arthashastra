// A small PDF writer for the monthly report (CR-095, decision 033). It draws text, boxes and lines on A4 pages with the
// Helvetica every PDF reader has, so there is no font file and no library: the same bytes on the phone and in the browser.
// Sizes are in points, and y runs from the top of the page down.

export const A4 = { width: 595, height: 842 } as const;
export type Hex = `#${string}`;
type Align = "left" | "right" | "center";
export interface TextStyle {
  size?: number;
  bold?: boolean;
  color?: Hex;
  align?: Align;
  /** Cuts the text with three dots when it is wider than this. */
  max?: number;
}

/** Widths of the letters from code 32 up, in thousandths of the size (the Adobe metrics of the two fonts). */
const REGULAR = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584,350,556,350,222,556,333,1000,556,556,333,1000,667,333,1000,350,611,350,350,222,222,333,333,350,556,1000,333,1000,500,333,944,350,500,667,278,333,556,556,556,556,260,556,333,737,370,556,584,333,737,333,400,584,333,333,333,556,537,278,333,333,365,556,834,834,834,611,667,667,667,667,667,667,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,500,556,556,556,556,278,278,278,278,556,556,556,556,556,556,556,584,611,556,556,556,556,500,556,500];
const BOLD = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584,350,556,350,278,556,500,1000,556,556,333,1000,667,333,1000,350,611,350,350,278,278,500,500,350,556,1000,333,1000,556,333,944,350,500,667,278,333,556,556,556,556,280,556,333,737,370,556,584,333,737,333,400,584,333,333,333,611,556,278,333,333,365,556,834,834,834,611,722,722,722,722,722,722,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,556,556,556,556,556,278,278,278,278,611,611,611,611,611,611,611,584,611,611,611,611,611,556,611,556];

/** Letters of the Windows alphabet that sit at another code than in Unicode. */
const WIN: Record<string, number> = { "\u2013": 150, "\u2014": 151, "\u2018": 145, "\u2019": 146, "\u201c": 147, "\u201d": 148, "\u2022": 149, "\u2026": 133 };

/** Text these fonts can show: the rupee sign becomes Rs, and a letter they do not have is left out. */
export function plain(text: string): string {
  return [...text.replace(/₹\s?/g, "Rs ").replace(/\u2212/g, "-").normalize("NFC")]
    .filter((c) => c in WIN || (c >= " " && c <= "~") || (c >= "\u00a0" && c <= "\u00ff"))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

const codes = (text: string): number[] => [...text].map((c) => WIN[c] ?? c.charCodeAt(0));
const n = (v: number): string => String(Math.round(v * 100) / 100);

export function textWidth(text: string, size: number, bold = false): number {
  const w = bold ? BOLD : REGULAR;
  return (codes(plain(text)).reduce((a, c) => a + (w[c - 32] ?? 556), 0) * size) / 1000;
}

/** The text, or its start with three dots when it is wider than `max`. */
export function fit(text: string, max: number, size: number, bold = false): string {
  const whole = plain(text);
  if (textWidth(whole, size, bold) <= max) return whole;
  let cut = whole;
  while (cut.length > 0 && textWidth(`${cut}...`, size, bold) > max) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}...`;
}

/** Lines no wider than `max`, broken between words. */
export function wrap(text: string, max: number, size: number, bold = false): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of plain(text).split(" ")) {
    const next = line ? `${line} ${word}` : word;
    if (line && textWidth(next, size, bold) > max) {
      out.push(line);
      line = word;
    } else line = next;
  }
  return line ? [...out, fit(line, max, size, bold)] : out;
}

const rgb = (hex: Hex): string => [1, 3, 5].map((i) => n(parseInt(hex.slice(i, i + 2), 16) / 255)).join(" ");
const literal = (text: string): string => `(${codes(text).map((c) => (c === 40 || c === 41 || c === 92 ? `\\${String.fromCharCode(c)}` : String.fromCharCode(c))).join("")})`;

export class PdfPage {
  private ops: string[] = [];
  private y = (top: number): string => n(A4.height - top);

  text(x: number, baseline: number, text: string, style: TextStyle = {}): void {
    const { size = 10, bold = false, color = "#191C1E", align = "left", max } = style;
    const said = max === undefined ? plain(text) : fit(text, max, size, bold);
    if (!said) return;
    const w = align === "left" ? 0 : textWidth(said, size, bold);
    const left = align === "right" ? x - w : align === "center" ? x - w / 2 : x;
    this.ops.push(`BT /${bold ? "B" : "R"} ${n(size)} Tf ${rgb(color)} rg ${n(left)} ${this.y(baseline)} Td ${literal(said)} Tj ET`);
  }

  /** A filled box. `radius` rounds the corners named in `round`. */
  box(x: number, top: number, width: number, height: number, color: Hex, radius = 0, round: "all" | "top" | "right" = "all"): void {
    if (width <= 0 || height <= 0) return;
    const r = Math.min(radius, width / (round === "right" ? 1 : 2), height / (round === "top" ? 1 : 2));
    const [tl, tr, br, bl] = [round !== "right" ? r : 0, r, round !== "top" ? r : 0, round === "all" ? r : 0];
    const right = x + width;
    const bottom = top + height;
    const k = 0.448; // how far the handles of a round corner sit from its end
    const p = (px: number, py: number): string => `${n(px)} ${this.y(py)}`;
    this.ops.push(
      [
        `${rgb(color)} rg ${p(x + tl, top)} m ${p(right - tr, top)} l`,
        tr ? `${p(right - tr * k, top)} ${p(right, top + tr * k)} ${p(right, top + tr)} c` : "",
        `${p(right, bottom - br)} l`,
        br ? `${p(right, bottom - br * k)} ${p(right - br * k, bottom)} ${p(right - br, bottom)} c` : "",
        `${p(x + bl, bottom)} l`,
        bl ? `${p(x + bl * k, bottom)} ${p(x, bottom - bl * k)} ${p(x, bottom - bl)} c` : "",
        `${p(x, top + tl)} l`,
        tl ? `${p(x, top + tl * k)} ${p(x + tl * k, top)} ${p(x + tl, top)} c` : "",
        "f",
      ]
        .filter(Boolean)
        .join(" "),
    );
  }

  line(x1: number, y1: number, x2: number, y2: number, color: Hex, width = 0.5, dash?: [number, number]): void {
    this.ops.push(`${rgb(color)} RG ${n(width)} w [${dash ? dash.join(" ") : ""}] 0 d ${n(x1)} ${this.y(y1)} m ${n(x2)} ${this.y(y2)} l S`);
  }

  content(): string {
    return this.ops.join("\n");
  }
}

/** The file: a catalog, the pages and the two fonts. It carries a title and nothing about who made it. */
export function buildPdf(pages: readonly PdfPage[], title: string): Uint8Array {
  const objects: string[] = [];
  const kids = pages.map((_, i) => `${5 + i * 2} 0 R`).join(" ");
  objects.push("<< /Type /Catalog /Pages 2 0 R /Lang (en-IN) /ViewerPreferences << /DisplayDocTitle true >> >>");
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  for (const font of ["Helvetica", "Helvetica-Bold"]) objects.push(`<< /Type /Font /Subtype /Type1 /BaseFont /${font} /Encoding /WinAnsiEncoding >>`);
  pages.forEach((page, i) => {
    const body = page.content();
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4.width} ${A4.height}] /Resources << /Font << /R 3 0 R /B 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`);
    objects.push(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
  });
  objects.push(`<< /Title ${literal(plain(title))} /Producer (Arthashastra) >>`);
  let out = "%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n";
  const at: number[] = [];
  objects.forEach((o, i) => {
    at.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((a) => `${String(a).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${objects.length} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Uint8Array.from(out, (c) => c.charCodeAt(0)); // every letter is one byte by now
}
