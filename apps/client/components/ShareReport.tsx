import { useState } from "react";
import { View } from "react-native";
import { istDay } from "@arthashastra/core/src/agents/ledger";
import type { ReportDetails } from "@arthashastra/core/src/insights/details";
import { reportFileName, reportPdf } from "@arthashastra/core/src/insights/pdf";
import { canShareFiles, download, savesFiles, shareFile, useAction } from "../lib/account";
import { useDevice } from "../lib/device";
import { formatMonth } from "../lib/format";
import { PrimaryButton, SecondaryButton } from "./Buttons";
import { Sheet } from "./Chrome";
import { SegmentedToggle } from "./Inputs";
import { FormError } from "./Screen";
import { Text } from "./Text";

const MIME = "application/pdf";
const INSIDE = {
  summary: "Totals, graphs, every category, recurring costs and where the income came from. No payee is named.",
  full: "All of the summary, plus the names of your payees and every payment with its date.",
} as const;

/** Makes the PDF of a month and hands it to the share sheet. It opens on the summary: names are only in it when chosen. */
export function ShareReport({ report, visible, onClose }: { report: ReportDetails; visible: boolean; onClose: () => void }) {
  const device = useDevice();
  const [what, setWhat] = useState<keyof typeof INSIDE>("summary");
  const { busy, error, run } = useAction();
  const name = reportFileName(report.month);
  const close = (): void => {
    setWhat("summary"); // the next report starts without names again
    onClose();
  };
  const give = (way: typeof shareFile): void =>
    void run(async () => {
      await way(name, reportPdf(report, { details: what === "full", madeOn: istDay(new Date(device.now()).toISOString()) }), MIME);
      close();
    });
  const shares = visible && canShareFiles(name, MIME);
  return (
    <Sheet visible={visible} title={`Share ${formatMonth(report.month)}`} onClose={close}>
      <SegmentedToggle
        options={[
          { id: "summary", label: "Summary" },
          { id: "full", label: "Full details" },
        ]}
        value={what}
        onChange={setWhat}
      />
      <Text variant="body-md">{INSIDE[what]}</Text>
      <Text variant="body-sm" className="text-on-surface-variant">
        Full account numbers, UPI IDs and your notes are never in it. The PDF is made on this device. It is not locked, so anyone who gets it can read it.
      </Text>
      <FormError message={error} />
      <View className="gap-3">
        {shares ? <PrimaryButton icon="share" label="Share PDF" busyLabel="Making the PDF" loading={busy} onPress={() => give(shareFile)} /> : null}
        {savesFiles ? shares ? <SecondaryButton icon="download" label="Save PDF" disabled={busy} onPress={() => give(download)} /> : <PrimaryButton icon="download" label="Save PDF" busyLabel="Making the PDF" loading={busy} onPress={() => give(download)} /> : null}
      </View>
    </Sheet>
  );
}
