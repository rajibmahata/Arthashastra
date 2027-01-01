# 035 Never miss a bill

Date: 2027-01-01 (CR-099). The owner asked how no one misses a bill, and chose this from the options shown. Before, a bill gave one notification 3 days ahead and none after, and a bank message that named a due date was thrown away.

## Decided
- **Reminders repeat until the bill is paid**, at 08:00 India time: 3 days before, on the day, and 1, 3 and 7 days after. Also 30 and 7 days before a yearly one, 14 before a half-yearly one, 7 before a quarterly one. A subscription renews by itself, so it is asked about once, 3 days after. A weekly payment has no reminder after its day, and a SIP only the one before.
- **One alert for each due date**, as before. What was told is found by comparing times, so no new column is needed and older app versions keep working.
- **The bank is surer than a pattern.** Card bills and loan EMIs in bank messages give the amount, the least to pay and the due date. This is read on the phone and only those fields are kept, as a settings row that syncs encrypted. It is never a payment and is in no total.
- **Paid** means that the payments since the message reach the least to pay, or the total when none is named, or that you said so. Interest on the rest of a card bill is not followed.
- **After a paid card bill** the next due date is a guess a month later, and it gives way to the next message. With no new message 3 days after it, there was nothing to pay.
- **A question instead of a wait.** After one or two payments of a bill, rent, insurance, education, a subscription or an EMI the app asks once whether it comes again. A loan from the tracker without a day is asked about too.
- **Home lists the month**: late first, then due, then paid, and what is due in the first 7 days of the next month. Card bills are listed but stay out of the recurring totals.
- **Planned notifications name no payee and no amount** (decision 031). At most 30 are planned, for 30 days.
- **The inbox is read once more** after the update, so that bills in messages of the last 90 days are found.

## Limits
- Only bank senders are read. Electricity, phone and insurance companies are not, because that changes the SMS declaration on Google Play.
- The message patterns were written from made-up examples. A wording that is not known gives no due date, never a wrong payment.
- A bill not seen paid for 45 days is no longer followed.
