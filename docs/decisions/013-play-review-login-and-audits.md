# 013 Play review login and the dependency audits

Date: 2026-12-22 (CR-057)

## Review login
Google Play reviewers need a sign in that works every time, and every sign in needs a second step. One account named by `REVIEW_EMAIL` may type the fixed `REVIEW_CODE` (12 to 32 digits) as that step.
- Off unless both are set. A weak code stops the server from starting.
- Never for an admin. The same lockout, rate limit and audit apply; the session is recorded as `password_review`.
- The account holds made up data only, so the code protects nothing of value. Delete the account and clear both settings after the review: a session already opened stays valid until then.

Rejected: turning the second step off for a role or for everyone, and a TOTP secret shared with Google (reviewers are not asked to run an authenticator).

## Audits
- `plist` is overridden to 5.x, which fixes GHSA-rwwr-mcmf-whxp. It is only used by Expo build tools.
- `css-select`, `css-what` and `domutils` are overridden to the fixed releases (advisories published 2026-12-23, such as GHSA-42h4-gpjh-8xhf). They come with `react-native-svg` for its CSS part, which the app does not use. **Remove the override when `react-native-svg` asks for these versions itself.**
- pip-audit ignores GHSA-rr9w-vmjp-9cg9 (Pillow `ImageMath` crash). No fixed release exists on 2026-12-22 and neither the server nor its PDF libraries call `ImageMath`. **Remove the ignore when Pillow ships a fix.**
