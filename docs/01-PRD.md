# 01 - Product Requirements

## Goal

One place that shows where every rupee goes (spending, EMI, investment, transfers, fixed costs), what is due next, and what to change, with almost no manual entry.

## Users

| Phase | User | Install |
| --- | --- | --- |
| 1 | Owner only | PWA + Android companion APK from own site |
| 2 | 3 to 5 testers | Same |
| 3 | Public beta (salaried Indian users with EMIs, SIPs, several cards) | PWA for all; Android companion optional |

## Features

| ID | Feature | Phase |
| --- | --- | --- |
| F1 | Account setup: register own bank accounts, cards, wallets, UPI IDs (last 4 digits / hashed) | 1 |
| F2 | SMS capture via Android companion: bulk history import, then new messages; bank senders only | 1 |
| F3 | Bank statement upload (PDF incl. password protected, CSV, XLSX) | 1 |
| F4 | Manual transaction form | 1 |
| F5 | Parsing and bank short-code decoding into structured transactions | 1 |
| F6 | Deduplication across SMS, statements and manual entries | 1 |
| F7 | Three-level classification (flow type, category, subcategory) with rules, ML, optional LLM, review queue | 1 |
| F8 | Validation: balance continuity, statement reconciliation, cross-checks, sanity alerts | 1 |
| F9 | Recurring detection: EMIs, SIPs, subscriptions, rent, bills, mandates; next due dates | 1 |
| F10 | Investment tracking from CAS (CAMS, KFintech, NSDL, CDSL) and Excel tracker; net worth; SIP confirmation | 1 |
| F11 | Alerts (Android local notifications; PWA on open): dues, card bills, renewals, maturities, low balance, unusual spend, monthly report | 1 |
| F12 | Dashboard: monthly money flow, left to spend, savings rate, due in 7 days | 1 |
| F13 | Monthly insight report | 2 |
| F14 | Chat agent over own data (device SQL tools, exact numbers) | 2 |
| F18 | Local-first storage with encrypted sync across devices | 1 |
| F19 | Password-derived keys, password change, admin-approved recovery or personal recovery code | 1 |
| F20 | Admin panel for recovery requests and users | 1 |
| F15 | iPhone Apple Shortcut forwarding endpoint | 2 |
| F16 | Export (CSV/XLSX) and permanent delete | 1 |
| F17 | Multi-user accounts and onboarding | 3 |

## Out of scope

- Moving money, paying bills, any write access to banks.
- Buy or sell recommendations for funds or stocks.
- Account Aggregator integration (needs a regulated partner; phase 3+ option).
- Subscription billing (not in scope now).

## Non-functional requirements

| Area | Requirement |
| --- | --- |
| Privacy | Financial data stored only on user devices; server holds ciphertext and account data only; SMS filtered on the phone; processing stateless |
| Security | Field-level AES-256-GCM for PII; 2FA; see 07-SECURITY.md |
| Accuracy | >= 95% correct classification on monthly 50-sample audit |
| Performance | SMS batch of 500 processed end to end < 60 s on a 2 vCPU VPS; dashboard API p95 < 300 ms |
| Footprint | All containers together < 1.5 GB RAM idle |
| Cost | Added running cost < INR 100 per month |
| Availability | Single VPS; daily encrypted backup; restore tested monthly |
| Language | English UI; INR formatting (lakh / crore grouping) |
