# 021 Offer the fingerprint, and ask for a code every 30 days

Date: 2026-12-30 (CR-078). The owner asked that people can turn on the fingerprint after their messages are read or after regular use, so that they do not type each time, and that a code from the authenticator is asked every 30 days.

## Decided
- **Offer it, do not only hide it in settings.** A sheet on Home, once there are payments or after three opens. After "Not now" it waits five opens, and it stops after three refusals. Only where the phone has a fingerprint or face enrolled. The web app has no such unlock.
- **The server decides the 30 days.** Its sign in already ended 30 days after the code, but the app went on without saying so and stopped syncing. Now an unlock that hears 401 stays locked and asks.
- **Password and code, not the code alone.** The server checks the password before it takes a code, and the fingerprint does not know the password. It also keeps the password remembered: it is what brings the data to a new phone.
- **No connection never locks anyone out.** The data is on the device, so it opens; the next unlock with a connection asks.
- **One refresh at a time.** Unlock, the open app and the background check share one renewal, because the server ends a sign in when an old refresh cookie comes back.

## Limits
A phone kept without a connection is not asked. Someone with the unlocked phone or its password can read the data on it either way; the code protects the account.
