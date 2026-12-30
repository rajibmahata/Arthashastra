# 019 Guided first time: introduction, authenticator steps, first Home

Date: 2026-12-24 (CR-064). The owner approved the design before it was built.

## Decided
- **The phone app introduces itself once**, in three pages. The web keeps its public front page. The Google Play listing uses the same words and picture; a test keeps them equal.
- **The authenticator is linked on the same phone first:** a link opens the code app. By hand and by QR code are the other two ways. A laptop starts with the QR code.
- **The app opens only after the backup codes are saved.** They have a page of their own, after the first code works.
- **Home asks for a source until there is something to show.** Any source counts: messages, a statement, cash, holdings or another device. This is worked out from the data. Only "Look around first" is kept, on this device.
- **One page asks for bank messages** (`/bank-messages`), with what is read, skipped, sent and kept before Android asks. Sources uses the same page.

## An unfinished setup
Linking the authenticator means leaving the app, and Android may close it. Before this, the setup key was only in memory, so the account could then never be opened.
- Kept until the setup ends, or for 7 days: email, authenticator key and link, backup codes. On Android in the Keystore backed store, in a browser for that tab only.
- Never kept: the password, the keys made from it, the Data Key. The password is asked again.
- Accepted: someone who can already read the secure store of an unlocked phone could see the authenticator key of an account that has no data yet. They still need the password.

## No new library
Copying a key (hidden from the clipboard preview on Android 13 and newer) and opening Google Authenticator are two functions in our own native module. The manifest names that one app under `queries`, and any app that takes an `otpauth` link, so the steps know when a code app is installed (CR-076). No permission is added.

## Not known until tried on a real phone
Whether the one tap link opens the code app on every phone. The by hand page is always one tap away.
