# 025: Not a payment, and payee names (CR-083, CR-084)

Date: 2026-12-31. Status: accepted by the owner.

## Context

An autopay alert says that money will be deducted later. It ended with "Ignore if paid", and the word "paid" was read as a
payment, so the alert counted and the real deduction counted again. A payee such as "13250 Apollo Pharmacy" was not read,
because a name had to start with a letter.

## Decision

- Words inside "if ... paid" and "ignore, already paid", and "is getting" or "will get" before a verb, say nothing about money
  that moved. What is left is an announcement, which is not recorded (`upcoming`).
- Alerts already saved are found once per device by reading their kept message again. They become `excluded` without
  `duplicate_of`: crossed out in Activity, in no total, balance or recurring entry. Nothing is deleted. This also covers an
  alert the owner had labelled, because its label stays and comes back with it.
- A payment that a statement or another message also reported is real and is left alone.
- No report of a real payment is joined to a record that is not a payment.
- "It is a payment" is remembered, so no device marks the record by itself again.
- A number of 4 to 9 digits in front of a name is a store number and is dropped. A shorter one is part of the name.
- Renaming a payee for all payments sets its alias, so the name of the bank still finds it. Renaming one payment gives it
  another payee, and reading the message again keeps that choice.
- The choices are settings rows, not columns: an older phone refuses a record with a column it does not know (decision 022).

## Consequences

Alerts give no due date. Due dates come from real payments, the tracker and what the owner adds, as before.
