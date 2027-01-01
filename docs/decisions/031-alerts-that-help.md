# 031 Alerts for investments and regular shops

Date: 2027-01-01 (CR-093). The owner found the alert section untidy, and asked which rules there are, for upcoming investments in the alerts and in a pop-up, and for a friendly note about regular expenses such as chicken every Sunday. The note must never say to stop.

## Decided
- **An investment is its own kind of alert.** A SIP is still stored as `due_soon`, so nothing is raised twice and older app versions can read it, but it is shown, switched on or off and worded as `investment_due`.
- **A regular shop is a habit, not a commitment** (decision 022 stays). `habits.ts` finds a shop paid on the same weekday in at least 5 of the last 8 weeks, where that weekday holds 60 percent or more of the visits. It has no due date and is in no total. Payments already in Recurring, rent, family and bills are left out.
- **The usual cost** is the range of those visits without the smallest and the largest one. The monthly figure is the average of up to 3 full months.
- **When:** in the list 3 days before, as a notification at 18:00 the evening before. Several shops on one day are one notification.
- **Words give facts only.** Manage this cost is a separate, optional step: the last months, a plan of your own, or no alerts for this shop. Going over a plan is not commented on. Choices are in the settings row `regular:<payee id>`.
- **The pop-up** opens on Home only, shows each alert once on a device, and never covers another pop-up. Kinds you switched off are left out.
- **Alerts clear themselves.** A due date leaves when it is paid, stopped or 3 days past; a shop when it is paid or its day is over; a low balance when the money is there; a check after 30 days. They are left out, not deleted, so what was dismissed stays dismissed.
- **Notifications while the app is closed.** Each time the app runs it hands Android the notifications of the next 30 days for investments, bills and regular shops. They show at their time without the app, a server or the background switch, also after a restart. They wait outside the encrypted database, so they name no payee and no amount; the details are in the app. One that was shown is not shown again, a payment made before takes it back the next time the app runs, and signing out removes them all. Low balance, price and the other checks need new data, so they show when the app opens, or in the background when that is switched on.
- **Together with Recurring (CR-094).** The usual month of a shop is worked out in one place (`usual-month.ts`), so both pages show the same figure. A shop you stop in Recurring gives no note either.
