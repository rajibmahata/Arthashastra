# 017 Ready for the store: menu, sign out, loading and permissions

Date: 2026-12-23 (CR-061).

## Decided
- **Five tabs stay.** The avatar opens a menu with what is not a tab: sources, report, notifications, password, help, look, lock and sign out. A laptop has settings, lock and sign out under its tabs.
- **One way to sign out.** It asks first, says what stays on the device, sends what is waiting and warns when that fails. Without a connection the server is told at the next start.
- **A loading ring is the only looping motion.** Long waits change their words. It stands still when the device asks for less motion.
- **First steps are worked out, not stored:** money, accounts, alerts, fingerprint. Only "Hide this" is kept, on this device.
- **A refused permission always has a way back.** When Android no longer asks, the app opens the phone settings.
- **Only declared permissions ship.** Libraries had added 22 more. They are blocked, and GitHub fails a pull request whose merged manifest holds anything undeclared.
- **The signing key stays with the owner.** The GitHub build is optional, runs only from `main` and uploads nothing to Google Play.

## Removed devices
A device removed from the account could never send a change again, even after a new sign in, and a browser lost those changes. After a sign in with password and code it now gets a new place in the account and sends what was waiting. It never comes back without that sign in: the app shows that it was removed.
