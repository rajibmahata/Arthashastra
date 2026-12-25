![Arthashastra: know where every rupee goes](docs/play-store/graphics/feature-1024x500.png)

# Arthashastra

**Know where every rupee goes. A private money tracker for India.**

Arthashastra shows what came in, what went out and what is left this month. It fills itself in from bank messages and statements, sorts every payment, and keeps your records on your own devices. It is an Android app, with a web version for a laptop.

Website: https://arthashastra.learnzzy.com

<p>
  <img src="docs/play-store/graphics/phone-1-home.png" width="200" alt="Home: what is left this month, income, spending and investments">
  <img src="docs/play-store/graphics/phone-2-activity.png" width="200" alt="Activity: payments with names and kinds">
  <img src="docs/play-store/graphics/phone-4-recurring.png" width="200" alt="Recurring: bills and subscriptions with the days until they are due">
</p>

The pictures use invented data.

## What it does

- **Fills itself in.** With your permission, the Android app reads SMS from bank senders. You can also upload a bank statement, an investment statement (CAS) or your own Excel list, or add a payment by hand.
- **Counts each payment once.** The same payment in a message and in a statement is joined, and moves between your own accounts are not counted as spending.
- **Shows the month.** Income, spending by day and category, investments, and what is left to spend.
- **Remembers what is due.** Bills, EMIs, SIPs and subscriptions, with reminders.
- **Shows what you own and owe.** Mutual funds, shares, deposits and loans.
- **Answers questions.** For example, how much you spent on food in November, worked out from your own payments.

It does not move money, show ads, offer loans or give investment advice. It is not linked to any bank or government body.

## Your privacy

- Records live on your devices. They are encrypted before they sync, and the server keeps only a locked copy it cannot read.
- Your password never leaves your device.
- On Android, bank messages are read on the phone. Message text is not sent to the server, and one time codes are not saved.
- Some work does use the server. Uploaded files are read there, and payee names and amounts are sent there to label payments. They are processed and not stored.
- If you forget your password, you can recover with a 24 word code that only you hold, or with help from the admin, whichever you chose at setup.

More: [security](docs/07-SECURITY.md) and [keys and sync](docs/12-LOCAL-FIRST-KEYS-AND-SYNC.md).

## Getting started

1. Create your account.
2. Link an authenticator app. The app guides you.
3. Turn on bank messages, or upload a statement.

The [user guide](docs/USER-GUIDE.md) explains every screen.

## For developers

| Path | What is there |
| --- | --- |
| `apps/client/` | Expo app: Android, web and admin panel |
| `packages/core/` | TypeScript core: encryption, device database, sync, SMS reading, agents |
| `services/arthashastra/` | Python API (FastAPI): accounts, encrypted sync, file reading, labelling |
| `tools/recover/` | Offline admin recovery tool |
| `infra/` | Docker Compose, Caddy, backups |
| `docs/` | Requirements, architecture, decisions, runbooks |

You need Node 22 or later, Python 3.12 with [uv](https://docs.astral.sh/uv/), Docker and make.

```sh
npm install
make web    # build the web app
make dev    # start the server and web app on https://localhost:8443
make test   # run the tests
make qa     # run every check
```

On Windows without make, `tasks.ps1` has most of the same targets.

Start with the [requirements](docs/01-PRD.md), the [architecture](docs/02-ARCHITECTURE.md) and [CLAUDE.md](CLAUDE.md), which holds the project rules. Changes are listed in [docs/CHANGE-REQUESTS.md](docs/CHANGE-REQUESTS.md).
