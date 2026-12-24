# SMS and Call Log permissions declaration

Play allows READ_SMS and RECEIVE_SMS only for listed uses. Ours is the exception **SMS-based money management** ("apps that track and manage budget"). Approval is decided by Google review and is not certain.

- Permissions: `READ_SMS`, `RECEIVE_SMS`
- Core functionality: recording bank transactions from bank SMS to track spending, budget, balances and bill dues.
- Why no alternative: Indian banks report payments by SMS. The SMS User Consent and Retriever APIs cover one time codes, not transaction history.
- Data handling: only bank sender messages are read; text is parsed on the phone and never sent to a server; one time codes and personal messages are not saved.

The store description must keep saying the app reads bank SMS, since it is the core feature.

## Review video (30 to 60 seconds, unlisted link)
Record on a phone with a test account and made up messages:
1. Sign in with a new account. On Home, tap Turn on bank messages (later it is under Sources and security, Allow).
2. Show the whole disclosure, then tap I agree, continue.
3. Accept the Android permission.
4. Show Your dashboard is ready, then Activity with the recorded transaction.

## If refused
Ship a Play build without the two SMS permissions (statement upload and manual entry), and keep SMS in the direct APK.
