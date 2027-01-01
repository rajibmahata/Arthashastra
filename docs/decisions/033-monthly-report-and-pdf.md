# 033 Monthly report with graphs and a PDF to share

Date: 2027-01-01 (CR-095). The owner asked for a way to the monthly report from Home and other places, a report with graphs and full details, and a PDF in one standard format that is easy to share with anyone.

## Decided
- **One source for the page and the PDF.** `insights/details.ts` works out everything once, with the clauses of `views/flow.ts`, so the page, the PDF and Home always show the same totals.
- **The PDF is made on the device** and is never sent to the server. It opens on Summary: totals, graphs, categories and income, with no payee named. Payee names and every payment are only in it after choosing Full details, and the choice goes back to Summary for the next report.
- **Never in the PDF:** full account numbers, UPI IDs, notes, the email of the account. A payee name that is a UPI ID or holds a long number is masked.
- **A small PDF writer of our own** (`insights/pdf-writer.ts`, about 170 lines) and no new dependency. The usual library has had no release for years, and a print to PDF by the system looks different on each phone and cannot be tested. The writer uses Helvetica, which every reader has.
- **The shared copy on Android** sits in the private cache of the app for 5 minutes, because the chosen app may read it after the share sheet closed. It is also removed at the next share and when the app starts.
- **The recurring cost of the month is in the report**, with expenses and investments apart. The figures are those of the Recurring page (`views/recurring-month.ts`, CR-096). What is still to come is said beside the total and never added to it. The summary shows it by purpose, without names.
- **Home offers the month on show.** In the first week of a month it offers the month that just ended.

## Limits
- Amounts say Rs in the PDF: Helvetica has no rupee sign. A name in Hindi, Bengali or another script cannot be drawn and says so.
- The PDF is not locked with a password.
- Category names made by the user are shown as written.
