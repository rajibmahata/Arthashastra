# 032 Recurring costs by purpose

Date: 2027-01-01 (CR-094). The owner asked to see what each recurring cost is for, with recurring expenses (household costs such as the chicken shop, and others) and recurring investments in separate sections that are easy to tell apart. A sample was shown first and approved.

## Decided
- **Two sections, never mixed.** Expenses in orange, investments in green, each with its own total a month, grouped by purpose. Card bills and money coming in stand below and are in neither total.
- **The purpose is the category of the payments.** Changing it on an entry relabels its payments as your own label, makes the rule for later ones, and so moves them in Activity and the totals too. When one payee has two entries, only the payments of the entry you change are relabelled, and the choice is kept on the entry.
- **Regular shops are in the expenses.** This changes decision 022, which left food and groceries out. A shop for food or groceries paid in each of the last 3 full months is listed under Daily needs with its usual month, the average of the last full months. It has no due date, no reminder and no place in the calendar. The section says how much of its total has a due date.
- **What the app cannot label is in neither total.** It was counted as a bill before, also when it was a SIP. It now waits under What are these for, with one tap for Expense or Investment.
- **No new columns.** The choice is in the settings row of the entry (`recurring:<id>`, field `purpose`), or `recurring:shop:<payee id>` for a shop, so older phones still sync.

## Limits
A shop that is paid in cash, or under a new name each time, is not found. Shopping, fuel and travel are still habits and are left out.
The note about weekly shops (CR-093, `habits.ts`) works out its month in the same way, so both show the same figure. When both are merged, the rounding and average can be one shared function.
