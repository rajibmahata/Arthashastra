# Plan M9a - Design system in code

Lead: frontend-engineer. Support: ux-designer. Branch: `m9a-design-system` (off M8).
Done when (docs/10): components render light and dark; axe clean.

## What is built (`apps/client`)

| Path | What |
| --- | --- |
| `design/tokens.json`, `tokens.ts` | Colours (light, dark), type, spacing, radius, motion, read from `design/stitch/kosh_design_system.md` |
| `tailwind.config.cjs`, `global.css`, `metro.config.cjs`, `babel.config.cjs` | NativeWind v4. Every colour is a CSS variable, switched by `ThemeProvider` (system scheme, user override later in Security settings) |
| `design/icons.generated.ts` | 65 Material Symbols paths bundled as SVG (`npm run icons`); no icon web font, no CDN |
| `app/_layout.tsx` | Fonts (Manrope, Instrument Sans, Fragment Mono) imported as `.ttf` files from the npm packages, so nothing is fetched at run time |
| `components/` | Every component of docs/11 section 5: AppHeader, MonthSwitcher, MoneyFlowBar, StatTile, AgentCard, DueRow, SearchField, FilterChips, InfoBanner, TxnRow, RadarAlertCard, CommitmentRow, SegmentedToggle, NetWorthCard, HoldingRow, ChatBubble, SourceRow, ToggleRow, BiometricCard, TextField, buttons, DividerLabel, BottomTabBar, Sheet, EmptyState, Skeleton, ErrorState, OfflineBanner |
| `lib/format.ts` | `formatINR` (Indian grouping, lakh and crore, true minus sign, integer paise only), days, due words |
| `fixtures/demo.ts` | One demo dataset for all screens (docs/11 finding 4): invented names only |
| `app/index.tsx` | Component gallery on the demo data (the real screens are M9b to M9d) |
| `scripts/design-qa.mjs` | Renders the web export at 390 x 844 in light and dark, saves screenshots to `design-qa/` (not committed), runs axe-core, and fails on any external request |

## Decisions (flagged)

| # | Decision | Why |
| --- | --- | --- |
| D1 | Success and warning get dark values (`status_dark` in tokens.json): `#86EFAC` and `#FCD34D` on dark | The Stitch file has none, and axe failed `#15803D` on the dark surface. Please confirm or give your own |
| D2 | `exactOptionalPropertyTypes` is off in `apps/client` only | React Native props pass `undefined` through; `packages/core` keeps it on |
| D3 | Money-flow segment colours are a fixed tone map, not class names held in data | The Tailwind scan cannot see class names inside fixtures (found when segments went missing) |
| D4 | Config files are `.cjs` | The package is `"type": "module"` |
| D5 | The avatar button reads "Account AV, sources and security" | axe: the visible text must be part of the accessible name |
| D6 | The gallery is the only route until M9b | Screens are built from the Stitch files one milestone at a time |

## Checks

vitest (format, tokens, AA contrast of every text and background pair in both themes, every Stitch icon bundled, demo numbers agree, no apostrophes in shipped copy), tsc, ESLint, `expo export` for web, `design-qa` (axe: 0 violations in light and dark, 0 external requests).

## Not verified

- Android (no emulator here): the same components use only React Native primitives, but nothing was run on a device.
- Pixel comparison with `design/stitch/reference/*.png` and Playwright visual baselines start with the real screens (M9c); the owner approves the first baseline.
- `npm audit` reports 6 moderate advisories, all inside Expo tooling (minimatch). They are dev-time packages; `make security` will list them.
