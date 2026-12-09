---
name: stitch-to-expo
description: Convert a Arthashastra screen from the Stitch HTML export in design/stitch/ into an Expo (NativeWind) screen with shared components, live data, all states and design QA.
---
# Convert a Stitch screen to Expo

1. Open `design/stitch/<file>.html` and `design/stitch/reference/<file>.png`, and read the matching row in docs/11-UI-SPEC.md section 3 (route and required fixes).
2. Break the HTML into sections and map each one to a component from docs/11-UI-SPEC.md section 5. Create a missing component in `apps/client/components/` only if no existing one fits; give it typed props and a story/example in `components/__examples__`.
3. Port Tailwind classes to NativeWind: keep token names (`bg-light-surface-container-lowest`, `text-light-primary`) and add the `dark:` variant with the matching dark token. Remove web-only classes that do not apply in React Native.
4. Replace every `material-symbols-outlined` span with `<Icon name="..."/>` (bundled SVG). Fonts come from the bundled Expo Google Fonts packages.
5. Replace hard-coded numbers and names with data from TanStack Query hooks; use `apps/client/fixtures/demo.ts` for previews and tests so every screen shows the same consistent dataset.
6. Apply the listed fixes for that screen (labels, filters, data corrections, copy).
7. Add loading skeleton, empty state, error with retry and offline banner.
8. Accessibility: label every icon-only control, 44 x 44 touch targets, check contrast.
9. Design QA (docs/11-UI-SPEC.md section 8): Playwright screenshot at 390 x 844 light and dark, compare with the reference PNG, list deviations in the PR summary; after owner approval save as the visual baseline.
10. Playwright test for the acceptance criteria in scope; then load the qa-gate skill.
