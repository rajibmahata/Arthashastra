# 020 Own domain: arthashastras.com

Date: 2026-12-25 (CR-067, CR-068). The owner asked to move the site from the learnzzy subdomain, and then to remove the old address. Changes the address in ADR 006, nothing else in it.

## Decided
- **One address opens the app: arthashastras.com.** www leads there. A browser keeps data apart per address, so a second working address would hold a second copy.
- **The old address is removed,** at the owner request (CR-068). Nothing in the repository names it as a working address. Its DNS record and its site file on the VPS are the owner steps in docs/runbooks/change-domain.md, step 6.
- **Phone apps built before the move stop working,** because they have the old address built in. They are replaced by a build made after the move. Data on the phone stays; sign in again after the update.
- **The server is moved by hand** with docs/runbooks/change-domain.md. No data changes.
