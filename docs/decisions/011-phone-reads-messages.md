# 011 - The phone reads bank messages; the server never sees them

Status: accepted by the owner on 2026-12-19 (plan "Phone reads, server blind", five steps). Step 1 built.

## Problem
The owner's rule is that customer data stays on the phone. Until now the phone filtered bank messages and then sent each message text to `/process/sms` to be read, and sent payee names to `/process/classify` and `/ml/train`. The server kept none of it, but it saw it for the length of a request.

## Decision
1. **Step 1 (built).** `packages/core/src/sms` (`codes.ts`, `parse.ts`, `index.ts`) is a TypeScript port of `parsers/sms/parse.py` and `codes.py`. `phoneReadsSms(api)` replaces only the `sms` call of the process api, so capture, read again, retry and the inbox are unchanged and reuse everything below them (account match and creation, dedup, merge with statements, balances, own moves). The app wires it in `lib/device.tsx` and `lib/background.ts`.
2. The Python reader stays the reference. `services/scripts/make_sms_parity.py` writes `fixtures/sms-parse-parity.json` (every message any Python SMS test uses, 100 now, and what the reader gives). `test_sms_parity_fixture.py` fails when it is stale; `packages/core/test/sms-parse.test.ts` fails when the phone reader differs. New bank wording is added in Python first, with its test, then the fixture is rebuilt and the port is fixed until both agree.
3. `/process/sms` is kept only for the iPhone Shortcut path (an iPhone cannot run the reader in the background) and for old app builds. The Shortcut path should be off by default and labelled as sending text to the server; to be done in step 5.
4. The text of a failed message kept in `sms_log` is masked like `sms_source` (long account or card numbers become XX and the last 4).

## Steps still to do (owner approved the whole plan)
2. Accounts. **Debit card (built):** the reader says `card_type` (debit, credit or unsaid). A debit card message goes to the bank account behind it: through a card number the owner linked (`payment_ids`, kind card), or, when the bank has exactly one of your accounts, linked on the spot. With two or none it leaves the payment without an account and invents nothing; it is no longer made into a credit card account. Still to do: second last 4 in a transfer, match by UPI id, merge found accounts. Known limit: a linked debit card number is also read by the label step as one of your own cards (4 digits in a payee name), which is unlikely to matter.
3. Balances: balance only messages kept as anchors, statement closing balance, day first ordering, chain check, card anchors.
4. Labels: port the rules engine and directory to the phone; train the model on keyed codes instead of payee names.
5. Hardening: screen capture block, auto lock, private notifications, batched sync, an anonymised sample tool, Shortcut path off by default, switch `/process/sms` off.

## Limits
The parity set is the messages we have (synthetic). A real message whose wording is not in it is read the same by both readers only by construction of the port, not by test. Python regex `\w`, `\d` and `\b` are Unicode aware, JavaScript ones are ASCII; bank messages are ASCII except the rupee sign, which both handle.
