# Plan M9f - Categories and rules, notifications, rule preview

Branch `m9f-rules-settings` (off main after M9e was pushed as PR #16).

## Built

| Where | What |
| --- | --- |
| `packages/core/src/agents/rules.ts` | `userRuleList` (payee found again from its hash), `previewRemember` (how many payments change, how many hand labels stay), `setRuleActive`, `deleteRule`, `categoryGroups` |
| `agents/alerts.ts` | `ALERT_KINDS`, `mutedKinds`, `setKindMuted` (a synced setting). `notifyDue` marks muted alerts as shown without a notification; they stay in the Alerts list |
| `app/rules.tsx` (S9) | Your rules with on/off and delete; categories with payment counts |
| `app/notifications.tsx` (S10) | One switch per alert kind; browser notification permission |
| `app/transaction.tsx` | Picking a category now shows a preview of the rule before Save label |
| Tests | 3 new vitest tests; Playwright: preview, save, rule listed, switched off, deleted, notification switch |

## Decisions (flagged)

| # | Decision | Why |
| --- | --- | --- |
| D1 | Deleting a rule keeps labels it already gave | Labels are history; you can change a payment by hand |
| D2 | A payment with no payee name cannot make a rule (the ATM case); the picker says it labels only that payment | There is nothing to match on |
| D3 | Muting hides the notification only; the alert is still raised and listed | You can still find it, and the checks keep working |

## Moved to M9g (not done here)

- **Theme choice:** the app has no dark colours yet. A switch with no dark theme behind it would be false, so this needs the dark palette first (open item: confirm the dark success and warning colours).
- **Passkeys:** needs the browser WebAuthn flow tested with a virtual authenticator; the server endpoints exist.
- **AI fallback toggle:** the server flag is off and no screen needs it before M12.
- Editing a rule's category, a rule built by hand (not from a payment), Recurring calendar (S4), onboarding (A1), quick label chips.

## Not verified
- Android notification permission and the 08:00 background task (M10).
