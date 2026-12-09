---
name: "Kosh Design System"
description: "Calm, high-clarity personal finance design system with deep teal primary, coral terracotta accent, tonal surface steps, and tabular financial typography."
---

## Overview

**Kosh** is a mobile-first personal finance agent for salaried Indian users. The interface must feel calm, trustworthy, and effortless to scan—never overwhelming like a spreadsheet or noisy like a lending app.

We use a **Tonal Minimalism** style: pure alabaster and white surface steps separate content without heavy borders, deep teal anchors primary actions and wealth growth, and coral terracotta highlights urgent alerts, price hikes, and discretionary overspend. Large tabular figures (`₹`) lead every screen so users see where their salary went at a glance.

## Colors

The palette pairs a deep, grounded **Teal** (`#003A3E` / `#0F5257`) with a warm **Coral Terracotta** (`#AB3425` / `#E05A47`) accent over crisp alabaster neutrals (`#F7F9FB`).

- **Primary:** Deep teal for primary actions, active navigation, and investment/SIP progress.
- **Secondary / Accent:** Coral terracotta for action alerts, unused subscription flags, and budget warnings.
- **Tonal Surfaces:** Layered neutral steps (`surface` -> `surface-container-low` -> `surface-container-lowest`) replace 1px card borders.
- **Semantic Status:** Emerald green (`#15803D`) for positive cash flow/income, amber (`#B45309`) for upcoming dues, and crimson (`#BA1A1A`) for errors or low-balance risks.

```yaml
colors:
  success: "#15803D"
  on-success: "#FFFFFF"
  success-container: "#DCFCE7"
  on-success-container: "#14532D"
  warning: "#B45309"
  on-warning: "#FFFFFF"
  warning-container: "#FEF3C7"
  on-warning-container: "#78350F"
  light:
    primary: "#003A3E"
    on-primary: "#FFFFFF"
    primary-container: "#0F5257"
    on-primary-container: "#E0F2F3"
    secondary: "#AB3425"
    on-secondary: "#FFFFFF"
    secondary-container: "#FFDAD4"
    on-secondary-container: "#6D0300"
    tertiary: "#50290C"
    on-tertiary: "#FFFFFF"
    tertiary-container: "#FFDBC7"
    on-tertiary-container: "#4D2609"
    error: "#BA1A1A"
    on-error: "#FFFFFF"
    error-container: "#FFDAD6"
    on-error-container: "#93000A"
    background: "#F7F9FB"
    on-background: "#191C1E"
    surface: "#F7F9FB"
    surface-dim: "#D8DADC"
    surface-bright: "#FFFFFF"
    surface-container-lowest: "#FFFFFF"
    surface-container-low: "#F2F4F6"
    surface-container: "#ECEEF0"
    surface-container-high: "#E6E8EA"
    surface-container-highest: "#E0E3E5"
    on-surface: "#191C1E"
    surface-variant: "#DBE4E5"
    on-surface-variant: "#404849"
    outline: "#707979"
    outline-variant: "#BFC8C9"
    inverse-surface: "#2D3133"
    inverse-on-surface: "#EFF1F3"
    inverse-primary: "#96D0D6"
  dark:
    primary: "#96D0D6"
    on-primary: "#00363A"
    primary-container: "#0F5257"
    on-primary-container: "#E0F2F3"
    secondary: "#FFB4A8"
    on-secondary: "#680200"
    secondary-container: "#8D1E12"
    on-secondary-container: "#FFEDEA"
    tertiary: "#F8B991"
    on-tertiary: "#4D2609"
    tertiary-container: "#6B3F20"
    on-tertiary-container: "#FFEDE4"
    error: "#FFB4AB"
    on-error: "#690005"
    error-container: "#93000A"
    on-error-container: "#FFDAD6"
    background: "#101415"
    on-background: "#E0E3E5"
    surface: "#101415"
    surface-dim: "#101415"
    surface-bright: "#363A3B"
    surface-container-lowest: "#0B0F10"
    surface-container-low: "#191C1E"
    surface-container: "#1D2022"
    surface-container-high: "#272A2C"
    surface-container-highest: "#323537"
    on-surface: "#E0E3E5"
    surface-variant: "#404849"
    on-surface-variant: "#BFC8C9"
    outline: "#899293"
    outline-variant: "#404849"
    inverse-surface: "#E0E3E5"
    inverse-on-surface: "#2D3133"
    inverse-primary: "#2B676C"
```

## Typography

**Manrope** gives headlines and large financial totals a crisp geometric presence. **Instrument Sans** handles UI labels, transaction descriptions, and conversational agent copy with high legibility at small sizes. **Fragment Mono** is used for reference codes, card last-4 digits, and monospace timestamps. All currency amounts (`₹1,20,000`) use `tabular-nums` so columns align cleanly.

```yaml
typography:
  display-lg:
    fontFamily: "Manrope"
    fontSize: 40px
    fontWeight: 700
    lineHeight: 46px
    letterSpacing: -0.75px
  display-lg-mobile:
    fontFamily: "Manrope"
    fontSize: 32px
    fontWeight: 700
    lineHeight: 38px
    letterSpacing: -0.5px
  headline-lg:
    fontFamily: "Manrope"
    fontSize: 28px
    fontWeight: 700
    lineHeight: 34px
    letterSpacing: -0.35px
  headline-md:
    fontFamily: "Manrope"
    fontSize: 22px
    fontWeight: 700
    lineHeight: 28px
    letterSpacing: -0.2px
  title-lg:
    fontFamily: "Manrope"
    fontSize: 18px
    fontWeight: 600
    lineHeight: 24px
    letterSpacing: -0.1px
  title-md:
    fontFamily: "Instrument Sans"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 22px
    letterSpacing: 0px
  body-lg:
    fontFamily: "Instrument Sans"
    fontSize: 16px
    fontWeight: 400
    lineHeight: 24px
    letterSpacing: 0px
  body-md:
    fontFamily: "Instrument Sans"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0px
  body-sm:
    fontFamily: "Instrument Sans"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 16px
    letterSpacing: 0.1px
  label-lg:
    fontFamily: "Instrument Sans"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: 0.1px
  label-md:
    fontFamily: "Instrument Sans"
    fontSize: 12px
    fontWeight: 600
    lineHeight: 16px
    letterSpacing: 0.2px
  label-sm:
    fontFamily: "Instrument Sans"
    fontSize: 11px
    fontWeight: 600
    lineHeight: 14px
    letterSpacing: 0.3px
  mono-sm:
    fontFamily: "Fragment Mono"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 16px
    letterSpacing: 0px
```

## Layout & Spacing

Mobile-first **Fluid Grid** inside a 390px viewport with `16px` horizontal page margins, `16px` vertical rhythm between primary cards, and `12px` internal card gaps. Built on a strict `4px` base step.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 12px
  gutter-lg: 16px
  gutter-xl: 24px
  section: 32px
  page-margin: 16px
```

## Elevation & Depth

**Tonal Layering** with zero drop shadows on standard cards and zero heavy borders. Hierarchy comes from stepping between `light-surface` (`#F7F9FB`), `light-surface-container-low` (`#F2F4F6`), and `light-surface-container-lowest` (`#FFFFFF`). Only floating bottom navigation bars or modal sheets use a subtle ambient shadow.

## Shapes

Pill-accented geometry: primary cards use `20px` corners (`rounded-xl`), inputs and nested tiles use `12px` (`rounded-md`), and all primary/secondary buttons, filter chips, and badges use `9999px` (`rounded-full`).

```yaml
rounded:
  sm: 8px
  DEFAULT: 12px
  md: 16px
  lg: 20px
  xl: 24px
  full: 9999px
```

## Motion & Micro-interaction

Fast, quiet, and deliberate. Button presses and chip toggles respond within `100ms`; sheet and modal transitions settle in `220ms` with smooth deceleration. Nothing loops or bounces.

```yaml
motion:
  state-change:
    duration: 100ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 220ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-exit:
    duration: 150ms
    delay: 0ms
    timingFunction: cubic-bezier(0.3, 0, 1, 1)
```

## Voice & Content Strategy

- **Tone:** Crisp, plain-spoken, and analytical—like a sharp, trustworthy finance partner. Never preachy, never salesy.
- **Capitalisation:** Sentence case for headings, buttons, and labels.
- **Action Labels:** Direct verb phrases (`Review actions`, `Set budget`, `Upload statement`, `Unlock with Face ID`).
- **Numbers & Currency:** Always format Indian Rupees with Indian comma grouping (`₹1,20,000`, `₹18,400`, `₹24.1L`) and `tabular-nums`.
- **Privacy Reassurance:** State clearly when data stays on-device or is read-only (`Only bank senders are read`, `PDF password never saved`).

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Chip** → `@components/chip.html` — `chip-action`, `chip-input`, `chip-with-icon`
- **Input Field** → `@components/input-field.html` — `input-field-text`, `input-field-icon`
- **Typography** → `@components/typography.html` — `typography-display`, `typography-body`, `typography-label`
