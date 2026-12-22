# App content forms

## Data safety
Collects data: **Yes**. Shares data: **No**. Encrypted in transit: **Yes**. Deletion can be requested: **Yes**, https://arthashastra.learnzzy.com/delete-account.html

| Data type | Collected | Processed only in memory | Required | Purpose |
| --- | --- | --- | --- | --- |
| Email address | Yes | No | Required | Account management |
| Other info: names (payee names) | Yes | Yes | Required | App functionality |
| Financial info: other financial info (amounts, payment modes, statements you upload) | Yes | Yes | Required | App functionality |
| Files and docs (statements and spreadsheets) | Yes | Yes | Optional | App functionality |
| Device or other IDs (device record for sync) | Yes | No | Required | App functionality, security |

SMS messages: **not collected** (read and kept on the phone). Synced records are encrypted on the device and cannot be read by the server, which Play does not count as collection.
No location, contacts, photos, advertising ID or analytics. Recheck this table whenever a `/process/*`, `/ml/train` or sync call changes.

## Other declarations
- Financial features: none of lending, banking, payments, trading or crypto. Pick the budgeting or personal finance management entry if the form offers one.
- Government app: No. Health: No. News: No. Ads: No.
- Target audience: 18 and over. Content rating: fill the questionnaire as a utility or finance app with no user generated content.
- App access: all features need a sign in. Follow the reviewer login steps in README.md.
