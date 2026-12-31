# 028 Asking a bank for the balance

Date: 2026-12-31 (CR-088). The owner asked for a professional accounts page, edited in place, and a quick balance check by missed call or voice number for common Indian and international banks.

## Decided
- **Only numbers read on the own website of the bank.** The owner suggested Google; fake bank numbers in search results are a common scam. `packages/core/src/banks.ts` keeps the page beside each number and one date for the check. A bank whose page shows no number, or could not be read, has a link and no number.
- **Where two pages of a bank differ**, the number that more or newer pages give is used (Kotak: 1800 274 0110 on its help page and an article, 1800 270 7300 on an older service page). The registration number of SBI Quick differs between two SBI pages, so the app links to the page and names none.
- **The dialler, not a call.** `tel:` opens the phone app with the number and you press call, so no call permission is asked and nothing changes for Google Play. `sms:` opens the messages app the same way. The app never sends.
- **The reply is read like any bank message**, on the phone. While a reply is awaited the inbox is looked at every 6 seconds, for 4 minutes at most, only with the page open.
- **A reply without an account number** counts only within 30 minutes of a check, for the only account of that bank.
- **Spoken balances and foreign banks are typed.** The app counts in rupees and does not read a balance in another currency.

## Limits
The wording and the sender name of real replies were not seen. A sender that is not on the list of bank senders is not read, and then the balance has to be typed. Numbers can change: check the pages again before a release and update `BANKS_CHECKED`.
