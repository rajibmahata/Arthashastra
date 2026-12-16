# Plan M9g - Theme choice and Recurring calendar

Branch `m9g-theme-calendar` (off main; M9f is PR #17).

## Correction to M9f

The M9f plan said the theme choice was held back because the app had no dark colours. That was wrong: the dark palette has existed since M9a (`design/theme.tsx` takes a `choice`). The choice is built here.

## Built

| Where | What |
| --- | --- |
| `lib/theme-choice.tsx` | Light, Dark or Same as device, kept in localStorage on this device only (not synced) |
| `app/security.tsx` | "Look" chips |
| `packages/core/src/views` | `dueCalendar(db, month)`: due dates of active repeating payments, stepped back and forward from the next due date; Monday-first weeks |
| `app/(tabs)/recurring.tsx` | Calendar view (S4) with month arrows, dots on due days and the list of the month's payments |
| `components/Rows.tsx` | `DueRow` takes `whenText` |
| Tests | vitest +2 (core 246 pass); Playwright: calendar in the demo build (month change), theme choice kept and axe-checked |

## Decisions
- D1 The look is per device: a phone can be dark and a laptop light.
- D2 The calendar includes SIP dates (they are payments on a date); the "fixed costs" figure still excludes SIPs.

## Still open (moved on)
- **Passkeys:** a passkey can sign in to the account, but the Data Key is wrapped by the password (docs/12). Whether a passkey may unlock the data on its own needs a design decision from the owner before any screen is built.
- AI fallback toggle (M12), onboarding (A1), quick label chips on rows, editing a rule's category.
