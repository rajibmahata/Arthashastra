# 020 Own domain: arthashastras.com

Date: 2026-12-25 (CR-067). The owner asked to move the site from arthashastra.learnzzy.com. Changes the address in ADR 006, nothing else in it.

## Decided
- **One address opens the app: arthashastras.com.** www leads there. A browser keeps data apart per address, so a second working address would hold a second copy.
- **The old address keeps answering `/api`,** because installed phone apps have it built in. Its pages lead to the new address.
- **That redirect is temporary (302) and is installed last,** after every browser has synced. A browser remembers a permanent one, and then changes left at the old address could not be reached.
- **The server is moved by hand** with docs/runbooks/change-domain.md. No data changes.

## Later
The old address can go when no phone uses an app built before the move. Until then keep its DNS record and certificate.
