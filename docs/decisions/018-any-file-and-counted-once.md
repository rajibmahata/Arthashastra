# 018 Any file can be uploaded, and a payment is counted once

Date: 2026-12-23 (CR-063). The owner asked to find and close every gap in payment totals, reading and uploads. The list is G1 to G17 in docs/01.

## Decided
- **Read exactly or refuse.** More formats and layouts are read, but a file whose amounts cannot be proven (no side, no date, a broken running balance) is refused whole, with a reason. Photos and scans are refused: a guessed amount is worse than none.
- **The bytes say what a file is, not its name.** Banks send HTML tables called .xls. `/process/detect` answers only the kind; each reader still checks its file.
- **Only your own decision stops two records from joining.** Before, any label did, so a statement uploaded first and a message later counted twice. When a record goes, your label and note move to the one that stays. When you decided about both, both stay.
- **A line of a statement is known by day, amount, side and balance** (or reference), because its text differs between PDF and Excel. Without balance and reference the text decides, as before.
- **Left is income minus spend plus refunds.** A refund is still not income, and spend still shows what was paid out, so both match the bank.
- **A listed payment has no account.** An own list does not say it. The bank record that arrives later takes its place, one for one.
- **Balance-only messages are kept as a setting** (`balance_seen:<account>`), not in a new column, so older phone builds still accept synced rows.

## Python libraries added
`xlrd` (old Excel) and `defusedxml` (safe XML for ODS and Excel XML). Both work in memory; nothing leaves the server.

## Accepted limits
- Two equal payments on one day where one is only in your list and the other only in the bank are taken for one payment.
- A credit on a card with a shop name is a refund, also when the bank uses the name of a payment app that is not in the list of payment words.
