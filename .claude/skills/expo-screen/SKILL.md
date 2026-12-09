---
name: expo-screen
description: Build or change a Arthashastra screen in the Expo app (web PWA and Android) following the UI spec, shared components and test conventions.
---
# Build a screen

1. Read the screen row in docs/11-UI-SPEC.md and any wireframe in the plan doc.
2. Route file in `apps/client/app/(tabs)/<screen>.tsx` (expo-router). Data via TanStack Query hooks in `apps/client/api/` generated from OpenAPI.
3. Compose shared components (MoneyBar, StatTile, TxnRow, DueRow, AlertCard, UploadCard) before creating new ones.
4. Format money with `formatINR(paise)` (lakh/crore grouping). Dates in Asia/Kolkata.
5. Implement loading skeleton, empty state with next step, error with retry, offline banner.
6. Arthashastra design tokens only (design/stitch/kosh_design_system.md: teal primary, coral accent, tonal surfaces); test light and dark. If the screen exists in design/stitch/, use the stitch-to-expo skill instead of designing from scratch.
7. Accessibility: labels on all controls, contrast AA, keyboard reachable on web.
8. Copy: short, plain, no apostrophes.
9. Playwright test for the acceptance scenario ids in scope, plus axe check. Android-only behaviour gets a Maestro flow.
