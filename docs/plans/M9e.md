# Plan M9e - Uploads, accounts, validation, transaction detail and label fixes

Lead: frontend-engineer. Support: client-core-engineer. Branch: `m9e-uploads-rules` (off the M9d branch).
Done when (docs/10, the parts that moved here from M9d): S5 upload, S6 Excel mapping, S7 validation status, S8 accounts and UPI IDs, S2 transaction detail, S1 review by fixing a label.

## Split (flagged)

Still to come in M9f: categories and rules lists with rule preview (S9), notification settings (S10), passkeys and the theme choice (rest of S11), quick label chips on rows, the Recurring calendar (S4), onboarding (A1).

## What is built

| Where | What |
| --- | --- |
| `packages/core/src/views` | `accountList`, `maskUpi`, `categoryOptions`, `transactionDetail` (plain words for source, label owner, mode) |
| `apps/client/lib/device.tsx` | `env` for the device agents: database, engine, stateless server API, payee hasher |
| `apps/client/app/accounts.tsx` | Add accounts (last 4 digits only), add UPI IDs (shown masked) |
| `apps/client/app/upload.tsx` | One screen for a bank statement (PDF, CSV or Excel), a CAS and the Excel tracker. Password asked once, never kept. Excel shows the proposed columns before importing. After an import the agents run: label, validate, recurring, alerts |
| `apps/client/app/validation.tsx` | Which dates each statement covers, lines only one side has |
| `apps/client/app/transaction.tsx` | Everything known about one payment, who labelled it and by which rule, a category picker with "Remember for this payee" (relabels earlier payments), notes |
| Hub | Upload rows are live; rows for Accounts and Validation added; Activity rows open the detail |
| Tests | vitest `views2.test.ts` (5); Playwright against the real API: add an account, a bad then good UPI ID, a password-locked PDF statement (no password, wrong password, right password), the same file again changes nothing, validation dates, open a transaction, relabel it and see it on the list |

## Decisions (flagged)

| # | Decision | Why |
| --- | --- | --- |
| D1 | A statement needs an account chosen first; the account form takes only 4 digits and drops the rest as you type | CLAUDE.md rule 4: no full account numbers |
| D2 | The file password lives in component state only and is cleared after every attempt, success or not | Rule 4 |
| D3 | The Excel columns are shown for a yes before anything is imported, then saved for next time | S6 |
| D4 | Label wording: You, Your own accounts, A built-in rule, A repeating pattern, The merchant list, The learning model, The AI helper | Maps the `label_source` values to words |
| D5 | "Remember for this payee" is on by default in the picker | It is what makes the next import need less review (AC7.2) |
| D6 | Upload error words come from the server problem types; anything else is a generic retry message | The server never echoes file content |

## Not verified

- Real bank statements and CAS files per bank (only the test PDF was used in the browser; the server parsers are tested on made-up files). AC5.1, AC6.x, AC10.x on real data stay open.
- CAS and Excel uploads were not run in the browser, only the statement.
- Android file picking (the file helpers are web only).
- The review queue is the Activity filter "Needs a label" plus the detail page: there is no swipe-through queue screen.
