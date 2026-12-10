"""Passkeys (WebAuthn) through the ``webauthn`` library. User verification is required, so a
passkey sign-in counts as two factors (plan M1 D3). RP ID and origin come from settings (D7)."""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Any

from webauthn import (
    generate_authentication_options,
    generate_registration_options,
    options_to_json,
    verify_authentication_response,
    verify_registration_response,
)
from webauthn.helpers import parse_authentication_credential_json
from webauthn.helpers.exceptions import WebAuthnException
from webauthn.helpers.structs import (
    AttestationConveyancePreference,
    AuthenticatorSelectionCriteria,
    PublicKeyCredentialDescriptor,
    ResidentKeyRequirement,
    UserVerificationRequirement,
)


class PasskeyError(Exception):
    pass


@dataclass(frozen=True)
class RegisteredPasskey:
    credential_id: bytes
    public_key: bytes
    sign_count: int


def registration_options(
    *,
    rp_id: str,
    rp_name: str,
    user_id: bytes,
    user_name: str,
    exclude: list[bytes],
) -> tuple[dict[str, Any], bytes]:
    opts = generate_registration_options(
        rp_id=rp_id,
        rp_name=rp_name,
        user_id=user_id,
        user_name=user_name,
        attestation=AttestationConveyancePreference.NONE,
        authenticator_selection=AuthenticatorSelectionCriteria(
            resident_key=ResidentKeyRequirement.REQUIRED,
            user_verification=UserVerificationRequirement.REQUIRED,
        ),
        exclude_credentials=[PublicKeyCredentialDescriptor(id=c) for c in exclude],
    )
    out: dict[str, Any] = json.loads(options_to_json(opts))
    return out, opts.challenge


def verify_registration(
    credential: dict[str, Any], *, challenge: bytes, rp_id: str, origin: str
) -> RegisteredPasskey:
    try:
        v = verify_registration_response(
            credential=credential,
            expected_challenge=challenge,
            expected_rp_id=rp_id,
            expected_origin=origin,
            require_user_verification=True,
        )
    except (WebAuthnException, ValueError, KeyError, TypeError) as exc:
        raise PasskeyError("passkey registration failed") from exc
    return RegisteredPasskey(v.credential_id, v.credential_public_key, v.sign_count)


def authentication_options(*, rp_id: str) -> tuple[dict[str, Any], bytes]:
    # No allowCredentials: discoverable credentials, the authenticator picks the account.
    opts = generate_authentication_options(
        rp_id=rp_id, user_verification=UserVerificationRequirement.REQUIRED
    )
    out: dict[str, Any] = json.loads(options_to_json(opts))
    return out, opts.challenge


def credential_ids(credential: dict[str, Any]) -> tuple[bytes, bytes | None]:
    """Credential id and user handle from an assertion, before it is verified."""
    try:
        parsed = parse_authentication_credential_json(credential)
    except (WebAuthnException, ValueError, KeyError, TypeError) as exc:
        raise PasskeyError("malformed passkey response") from exc
    return parsed.raw_id, parsed.response.user_handle


def verify_authentication(
    credential: dict[str, Any],
    *,
    challenge: bytes,
    rp_id: str,
    origin: str,
    public_key: bytes,
    sign_count: int,
) -> int:
    """Verify an assertion and return the new sign count."""
    try:
        v = verify_authentication_response(
            credential=credential,
            expected_challenge=challenge,
            expected_rp_id=rp_id,
            expected_origin=origin,
            credential_public_key=public_key,
            credential_current_sign_count=sign_count,
            require_user_verification=True,
        )
    except (WebAuthnException, ValueError, KeyError, TypeError) as exc:
        raise PasskeyError("passkey sign in failed") from exc
    return v.new_sign_count
