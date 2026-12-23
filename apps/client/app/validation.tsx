import { reconcileReport } from "@arthashastra/core/src/agents/ledger";
import { alertList, accountList } from "@arthashastra/core/src/views/index";
import { Card, EmptyState, InfoBanner, SubScreen, Text } from "../components";
import { useDevice, useView } from "../lib/device";
import { formatDay } from "../lib/format";

/** S7: what the app could not match, so you know how far to trust the numbers. */
export default function Validation() {
  const device = useDevice();
  const { data } = useView((db, now) => ({
    accounts: accountList(db),
    covered: db.all("SELECT 1 FROM settings WHERE deleted = 0 AND key LIKE 'statement_cover:%' LIMIT 1").length > 0,
    report: device.engine ? reconcileReport({ db, engine: device.engine }) : { statementOnly: [], smsOnly: [] },
    gaps: alertList(db, now).filter((a) => a.kind === "balance_gap"),
  }));
  const spans = (id: string): string => {
    const row = device.db?.all<{ value: string }>("SELECT value FROM settings WHERE deleted = 0 AND key = ?", [`statement_cover:${id}`])[0];
    const list = row ? (JSON.parse(row.value) as [string, string][]) : [];
    return list.length ? list.map(([a, b]) => `${formatDay(a, true)} to ${formatDay(b, true)}`).join(", ") : "No statement uploaded yet";
  };
  return (
    <SubScreen title="Validation status">
      {data && data.accounts.length === 0 ? (
        <EmptyState icon="verified_user" title="Nothing to check yet" text="Add an account and upload a statement to see how well your records match the bank." />
      ) : null}
      {data?.accounts.map((a) => (
        <Card key={a.id}>
          <Text variant="title-md">{a.name}</Text>
          <Text variant="body-sm" className="text-on-surface-variant">
            Statements cover: {spans(a.id)}
          </Text>
        </Card>
      ))}
      {data && data.accounts.length > 0 && !data.covered ? <InfoBanner tone="info" text="Upload a statement to check your bank messages against it" /> : null}
      {data ? (
        <>
          {data.covered ? (
            <>
          <InfoBanner
            tone={data.report.statementOnly.length === 0 ? "success" : "warning"}
            text={data.report.statementOnly.length === 0 ? "Every statement line has a matching bank message or none were expected" : `${data.report.statementOnly.length} statement lines have no bank message`}
          />
          <InfoBanner
            tone={data.report.smsOnly.length === 0 ? "success" : "warning"}
            text={data.report.smsOnly.length === 0 ? "Every bank message inside a statement period appears on the statement" : `${data.report.smsOnly.length} bank messages are missing from the statement`}
          />
            </>
          ) : null}
          {data.gaps.map((g) => (
            <InfoBanner key={g.id} tone="alert" text={g.body} />
          ))}
        </>
      ) : null}
    </SubScreen>
  );
}
