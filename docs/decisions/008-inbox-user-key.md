# 008 - One inbox key per user, derived from the Data Key

Status: accepted (M13). The build plan said the result is sealed to a device public key.

Decision: the inbox key pair is derived from the Data Key (`subKey(dk, "inbox")`), so every device of the user holds the same private key and the server holds only the public half.

Why: a per device key would need the server to pick a device, and a message would be lost or duplicated if that device was offline or removed. With one user key any device can collect and acknowledge. The Data Key is already shared by all devices through wrapped copies, so no new secret is spread.

Consequence: rotating the Data Key must re-register the inbox public key (the app does this on every open) and items sealed to the old key become unreadable and are dropped.
