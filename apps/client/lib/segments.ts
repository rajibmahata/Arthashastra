import type { FlowGroup, HomeView } from "@arthashastra/core/src/views/index";
import type { Segment, SegmentTone } from "../components/Surfaces";
import { splitPercent } from "./split";

const LABEL: Record<FlowGroup, { flow: string; tone: SegmentTone }> = {
  fixed: { flow: "Fixed costs", tone: "primary" },
  investments: { flow: "Investments", tone: "tertiary" },
  daily: { flow: "Food and daily", tone: "secondary" },
  lifestyle: { flow: "Shopping and fun", tone: "warning" },
  transfers: { flow: "Transfers", tone: "outline" },
  other: { flow: "Other", tone: "neutral" },
};
const ORDER: FlowGroup[] = ["fixed", "investments", "daily", "lifestyle", "transfers", "other"];

/** The parts of the money bar on Home and in the monthly report: each kind of cost, then what is left. */
export function moneySegments(h: Pick<HomeView, "groups" | "leftPaise">): Segment[] {
  const out: Segment[] = [];
  const pct = splitPercent([...ORDER.map((g) => h.groups[g]), Math.max(0, h.leftPaise)]);
  ORDER.forEach((g, i) => {
    if (h.groups[g] > 0) out.push({ ...LABEL[g], group: g, paise: h.groups[g], pct: pct[i] ?? 0 });
  });
  if (h.leftPaise > 0) out.push({ flow: "Left over", paise: h.leftPaise, pct: pct[ORDER.length] ?? 0, tone: "success" });
  return out;
}
