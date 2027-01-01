# 11 - UI Specification and Design Implementation Plan

Source of truth for visuals: the Stitch export in `design/stitch/` (9 HTML screens + `kosh_design_system.md`). Reference renders are in `design/stitch/reference/*.png` (rendered offline at 390 x 844, so icon glyphs show as text and fonts fall back; use the HTML for exact markup).

## 1. Design system (Arthashastra)

Adopt `design/stitch/kosh_design_system.md` exactly.

| Area | Rule |
| --- | --- |
| Colours | Deep teal primary (#003A3E / #0F5257), coral terracotta accent (#AB3425 / #E05A47), alabaster neutrals; success #15803D, warning #B45309, error #BA1A1A; full light and dark token sets |
| Surfaces | Tonal layering (surface -> surface-container-low -> surface-container-lowest), no borders, no shadows except bottom nav and sheets |
| Type | Manrope (headlines, totals), Instrument Sans (UI, body), Fragment Mono (refs, last-4, timestamps); all money `tabular-nums` |
| Shape | Cards 20 px radius, inputs/tiles 12 px, buttons/chips/badges full pill |
| Spacing | 4 px base; page margin 16, card gap 16, inner gap 12 |
| Motion | State change 100 ms ease-out; sheets 220 ms enter, 150 ms exit; no bounce. The only loop is the loading ring (`Loader`, `Spinner`), and it stands still when the device asks for less motion (owner request, CR-061) |
| Voice | Sentence case, verb-first actions, privacy reassurance lines, Indian number grouping (₹1,20,000, ₹24.1L), no apostrophes |

## 2. Implementation approach (Expo, library-only)

| Need | Implementation | Note |
| --- | --- | --- |
| Styling | NativeWind v4 (Tailwind for React Native); `tailwind.config.js` built from the Arthashastra tokens (copy the colour map from any Stitch file `tailwind-config` block), `darkMode: 'class'` | Same class names as Stitch where possible, so markup ports quickly |
| Fonts | `@expo-google-fonts/manrope`, `@expo-google-fonts/instrument-sans`, `@expo-google-fonts/fragment-mono` (font files bundled in the app, no runtime call to Google) | Replace the Google Fonts `<link>` |
| Icons | `@material-symbols/svg-400` SVGs bundled via `react-native-svg` + `react-native-svg-transformer`; one `Icon` component maps names used in Stitch (home, receipt_long, event_repeat, trending_up, auto_awesome, tune, fingerprint, ...) | Replace the Material Symbols web font CDN |
| Tailwind CDN | Removed; NativeWind compiles at build time | No third-party runtime calls |
| Money bar | Plain flex `View` segments with widths from data | No chart library needed |
| Biometrics | Web PWA: WebAuthn passkey (platform authenticator: Face ID, fingerprint, Windows Hello) via backend `webauthn` library; Android companion: `expo-local-authentication` to unlock the app | "Unlock with Biometrics" card |
| Theme | System default, user override in Security settings | Dark tokens exist but no Stitch screen shows dark mode: build it from tokens |

## 3. Screen inventory and validation

| Stitch file | Route (expo-router) | Status | Required fixes before or during build |
| --- | --- | --- | --- |
| sign_in_biometric_unlock.html | app/(auth)/sign-in.tsx | Ready with fixes | Replace the real email in the field with a placeholder; password sign-in must continue to a TOTP step (missing screen A2); passkey button calls WebAuthn; add aria labels to the visibility toggle and biometric card |
| create_account.html | app/(auth)/create-account.tsx | Ready with fixes | Step 2 of 2 is missing (A3: TOTP setup + recovery codes); mobile number optional and stored encrypted; in phase 1 the route is disabled after the first user; password rule says 10 characters, enforce in API too |
| reset_password.html | app/(auth)/reset-password.tsx | Change needed | Send code by email only (own SMTP). SMS codes need a third-party SMS gateway, which breaks the library-only rule; change copy to "registered email". Step 2 missing (A4: enter code + new password); also allow recovery code |
| home_money_flow.html | app/(tabs)/index.tsx | Ready with fixes | Money bar has an unlabelled grey segment (legend sums to 91%): add "Transfers 9%"; rename "SIP" to "Investments"; top-right `tune` icon becomes Alerts bell with badge (opens S3); add labels to month chevrons; agent card actions open Review actions sheet |
| activity_transactions.html | app/(tabs)/activity.tsx | Ready with fixes | Add filter chips "Income" and "Own" (own-account moves); use a true minus sign (−) not hyphen; row tap opens Transaction detail (S2, missing); review banner opens Review queue (S1, missing); quick chips (Rent, Loan to friend, Family) map to transfer_person categories and create a rule on tap |
| recurring_radar.html | app/(tabs)/recurring.tsx | Fix data | Fixed costs ₹38,250 equals EMIs + Subscriptions + Bills and excludes SIPs (₹15,000): label it "Fixed costs (excl. SIPs)" or show SIPs in a separate block. Since CR-079 rent, family and help are in it too, and card bills are listed but not in it. Since CR-094 the page has a section for expenses (tertiary container) and one for investments (success container), grouped by purpose, and the hero shows both totals. Since CR-096 the page shows one month: month arrows, a hero with paid and still to come, one box for each side with a row for each item (purpose, last payment, state), and bars for the last 6 months. The calendar (S4) opens from the icon beside the title |
| wealth_net_worth.html | app/(tabs)/wealth.tsx | Ready | Numbers are consistent (24.1L − 5.7L = 18.4L; holdings sum to 24.1L). Add as-of date per source, a Gold / Other row when present, and make rows tappable for holding detail (phase 2) |
| ask_agent_chat.html | app/(tabs)/ask.tsx | Phase 2 (M12) | Add empty state with 3 suggested questions, streaming/thinking state, error state; until M12 the fifth tab shows Alerts (S3) |
| sources_security.html | app/sources.tsx (opened from avatar) | Ready with fixes | Export formats must say CSV / XLSX (not JSON/CSV); add rows: Devices and sync status, Backup file, Accounts and UPI IDs (S8), Notifications (S10), Categories and rules (S9), Security: 2FA, passkeys, sessions (S11), AI fallback on/off (LLM_ENABLED per user); APK button opens install sheet (S12) |

## 4. Global findings (apply to every screen)

1. **Dark mode not designed:** 0 `dark:` classes in the export. Implement dark variants from the Arthashastra dark tokens and test both themes.
2. **External CDNs:** Tailwind CDN, Google Fonts and Material Symbols CDN must be replaced by bundled packages (section 2).
3. **Accessibility:** icon-only buttons need labels; minimum touch target 44 x 44; contrast AA on coral-on-pink alert cards must be checked with axe.
4. **Demo data inconsistency:** Home says EMI 28% (₹33,600) while Recurring shows EMIs ₹27,500. Use one demo dataset (`apps/client/fixtures/demo.ts` and the API seed) so every screen agrees.
5. **No states designed:** add loading skeleton, empty, error with retry and offline banner per screen.
6. **Personal data in mocks:** no real names, emails or phone numbers in fixtures or screenshots.
7. **Links:** Stitch hrefs (`../home/Home.html`) do not match file names; ignore them and use the route table above.
9. **App name:** the Stitch screens show a "Kosh" wordmark. The app is named **Arthashastra**: use it in the header wordmark, sign-in title, PWA manifest (`name` and `short_name` "Arthashastra"), Android app label, page titles and email copy. The design system file keeps its original name.
8. **Component sticker sheets:** the design system refers to `components/*.html`, which are not in the export; derive components from the screens (section 5).

## 5. Component library (`apps/client/components/`)

| Component | Seen in | Props |
| --- | --- | --- |
| AppHeader | all tabs | title?, showAlerts, alertCount, avatarInitials |
| MonthSwitcher | Home | month, onPrev, onNext |
| MoneyFlowBar + Legend | Home | segments [{flow, paise, pct}] |
| DailyBars + BiggestDays | Home | DailySpend (one bar per day, average line; tap a bar or a row opens the day sheet) |
| CategoryBars | Home | CategorySpend[] (biggest first, change on last month) |
| StatTile | Home, Wealth | label, valuePaise, tone |
| AgentCard | Home | insights [], onReview |
| DueRow | Home | name, sub, amountPaise, dueDate, tone |
| SearchField | Activity | placeholder, value |
| FilterChips | Activity | options, selected |
| InfoBanner | Activity, Wealth | tone (warning, success, alert), text, trailing |
| AccountMenu, SignOutSheet | Every tab, Security, Unlock | visible, onClose |
| Loader, Spinner | App start, opening data, signing out, busy buttons | title, lines (later lines replace the first when it takes long) |
| SetupCard | Home | none; hides itself when all steps are done |
| TxnRow | Activity | txn (list decides the sign, duplicate crosses it out), onPress, tick?, quickChips?, needsReview |
| PaymentList, PaymentSheet | Activity, Payments behind a total | rows, today, from; id |
| SuspectCard | Activity | suspects. Shows both payments with their times and why the app asks. A tap shows a loader, then the tick, then the next question. Mark all opens a list with every copy ticked, and can be undone |
| DayPicker | Activity | day, month (null when closed), lastMonth, today, busy (days with payments), onOpen, onMonth, onClose, onPick (null for the whole month) |
| RadarAlertCard | Recurring | alerts [] |
| CommitmentRow | Recurring | group, count, amountPaise, icon |
| SegmentedToggle | Recurring | options, value |
| NetWorthCard | Wealth | netPaise, assetsPaise, loansPaise |
| HoldingRow | Wealth | name, source, asOf, valuePaise |
| ChatBubble, SuggestedActionCard, ChatInput | Ask | message, actions |
| SourceRow | Sources | title, status badge, sub, actionLabel, onAction |
| ToggleRow | Sources, Create account | icon, title, sub, value |
| BiometricCard | Sign in | onPress |
| TextField | Auth | icon, label, secure, trailingAction |
| PrimaryButton, SecondaryButton, IconButton | all | label, icon, loading |
| DividerLabel | Sign in | text |
| BottomTabBar | tabs | active |
| Sheet | uploads, actions | title, children |
| EmptyState, Skeleton, ErrorState, OfflineBanner | all | |

Money formatting: `formatINR(paise, {compact})` returns ₹1,20,000 or ₹24.1L; negative values use the true minus sign.

## 6. Gap plan: screens not in the Stitch export

Design these in Stitch with the same Arthashastra system (preferred), or Claude Code builds them from the component library and the owner approves screenshots.

| ID | Screen | Purpose | Phase |
| --- | --- | --- | --- |
| A1 | Onboarding (4 steps) | What is read and never read; register accounts and UPI IDs; install companion or upload first statement; confirm 5 to 10 uncertain items | 1 |
| A2 | Two-factor verify | TOTP code after password sign-in | 1 |
| A3 | Authenticator setup | Four steps: get a code app, link it (by link, by hand or QR code), type the code, save the backup codes. A laptop shows QR code, key and code on one page | 1 |
| A0 | Introduction | Three pages at the first open of the phone app, with the words and picture of the store listing | 1 |
| H0 | First Home | Two ways to add payments, until there are any: bank messages or a statement. Then the dashboard | 1 |
| H2 | PrivacyBar, SecurityTicks | First line of Home: records stay on the phone, encrypted; says when an encrypted copy syncs. Opens "Where is my data?". The same with ticks on Create account and the bank messages pages. Words in `lib/privacy-words.ts` | 1 |
| H1 | Bank messages | What is read and why, reading, ready; or refused, none found, not finished | 1 |
| A4 | Reset password step 2 | Email code + new password, or recovery code | 1 |
| S1 | Review queue | Uncertain items sorted by amount, one-tap confirm or change + remember | 1 |
| S2 | Transaction detail | Decoded bank codes in plain words, sources (SMS, statement), rule that labelled it, audit history, split, notes | 1 |
| S3 | Alerts | Upcoming and past alerts, dismiss, snooze | 1 |
| S4 | Recurring calendar | Month grid of due dates | 1 |
| S4b | Repeating payment | One entry: next due, last paid, its payments, I paid this, change, stop or remove. The same page without an id adds one | 1 |
| S2a | What is this payment? | In the payment popup: Expense (with its category), Credit card bill, Invested, Own account, Lent, Income, Refund. For money received: Income, Expense, Credit card bill, Refund, Own account, Lent | 1 |
| S2b | Which account did it go to? | Right under Own account in the payment popup, and on the payment page: the payments that fit, then your other accounts with their balance. The chosen one is ticked and can be changed. A link opens it on the Accounts page (CR-097) | 1 |
| S5 | Upload flow | File pick, password sheet (never saved), progress, result (parsed count, errors, reconciliation summary) | 1 |
| S6 | Excel mapping | Detected columns mapped to fields, preview rows | 1 |
| S7 | Validation status | Balance gaps, unreconciled lines, last CAS date | 1 |
| S8 | Accounts and UPI IDs | Add, edit, mask display | 1 |
| S9 | Categories and rules | Category list, rule list, rule preview before save | 1 |
| S10 | Notification settings | Alert types, times, Android notification permission | 1 |
| S11 | Security settings | 2FA, passkeys, sessions, theme, AI fallback toggle | 1 |
| S12 | Android companion install sheet | Download APK, install steps, permission explainer | 1 |
| S13 | iPhone Shortcut guide | Step-by-step setup | 2 |
| S14 | Delete account confirmation | Re-auth, final warning, wipe this device | 1 |
| K1 | Recovery choice at signup | Admin can help recover vs Only I can recover (show 24-word code, confirm 3 words) | 1 |
| K2 | Unlock screen | Password or biometric unlock of the local data on app open | 1 |
| K3 | Forgot password flow | Email code, waiting for admin approval, temporary password, set new password | 1 |
| K4 | Devices and sync | Devices list, revoke, last sync, pending changes, snapshot status | 1 |
| K5 | Admin panel (/admin) | Recovery requests (approve, download blob, upload result, reject), users list, audit | 1 |
| S15 | Monthly report | Totals, sentences, graphs (months, kinds of cost, categories, days), income, payees, biggest payments, and Share as PDF (Summary or Full details) | 2 |

## 7. Navigation

Bottom tabs (as designed): Home, Activity, Recurring, Wealth, Ask. Before M12, the fifth tab is Alerts. Avatar (top right) opens Sources and security; Alerts bell opens S3. From 1000 px wide the same five tabs stand in a bar on the left and the content is a 720 px column. Auth stack: sign-in, create-account, reset-password, two-factor.

## 8. Design QA

1. For each implemented screen, Playwright renders the web build at 390 x 844 with the demo dataset, light and dark.
2. Compare against `design/stitch/reference/<screen>.png` side by side; list deviations (layout, spacing, type, colour) in the PR. Owner approves the first baseline.
3. Approved screenshots become Playwright visual baselines (`toHaveScreenshot`, maxDiffPixelRatio 0.02) to catch regressions.
4. axe-core: 0 serious or critical issues.
5. Copy check: sentence case, no apostrophes, INR formatting.
