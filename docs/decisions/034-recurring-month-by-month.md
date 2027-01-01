# 034 Recurring costs month by month

Date: 2027-01-01 (CR-096). The owner found the Recurring page slow to read, and asked for the recurring cost of each month and the last payment of each item. A sample was drawn and the page was built like it. The owner has not approved the design yet.

## Decided
- **One month at a time.** The top of the page says what the month comes to, what is paid and what is still to come. Before, it was an average month.
- **A cost counts in full in its own month.** A yearly premium is no longer spread over 12 months. Past months are real payments only.
- **One definition.** `recurringMonth` in `views/recurring-month.ts` gives the figures to this page and to the monthly report. A payment counts in the month you moved it to (`COUNTS_AT`).
- **Still to come** is every due date left in this month, and one that was missed before, counted once. A shop adds what is left of its usual month. A shop you visit once a month is done after that visit.
- **Unpaid first.** One row for each item: what it is for, the last payment, and where it stands. The purpose is on the row, so the boxes for each purpose are gone. A weekly payment can have two rows, one for what is left and one for what is paid.
- **Ended and stopped.** An item that ended still counts in the months it was paid. One you stopped counts in no month.
- **What you said you paid is kept for each month** (`paidLog` in the settings row of the entry). Before, only the last day was kept. When the app reads that payment later, it is counted once.

## Limits
- The shops in past months are the ones that are regular now. A shop you no longer go to is not in them.
- Past months go back as far as the payments the app has read.
- The list of what is due in the next 7 days is gone from this page. Home still shows it, and the calendar shows the month.
