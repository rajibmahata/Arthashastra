# 026 Automatic debits without a name

Date: 2026-12-31 (CR-087). The owner sent a bank message, "a debit by NACH of Rs ...", and said it is a mutual fund payment. The message names no one, and a loan EMI or an insurance premium arrives in the same words.

## Decided
- **Not every NACH debit is a mutual fund.** Without a name the app asks once. It does not guess.
- **Your answer is for that debit.** "Remember" makes a rule for the same account and the same exact amount, in the past and the future. Before, the rule was for the payee "NACH debit", so one mutual fund label would have spread to every loan and premium.
- **The server is not changed.** The account and amount are part of the text that is hashed on the phone with your key (`agents/autopay-key.ts`), in the field that carried the hash of the payee.
- **What the phone learns follows the same line.** Two labels by hand for the same account and amount teach it. The nearest match and the linear model leave these debits out.
- **One tap on Investment means mutual funds** for such a debit, since a SIP is the most common one. The category can be changed.
- **Recurring keeps them apart** by account and steady amount.

## Limits
When the amount of a SIP or an EMI changes, the app asks once more. Two debits of the same amount from the same account cannot be told apart. A rule made earlier for every "NACH debit" stops working and is no longer listed; labels it gave stay until you change them. Transfers without a name ("NEFT transfer", "Bank transfer") still share one rule.
