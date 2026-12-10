"""Field encryption and search keys (docs/07-SECURITY.md, skill secure-field).

- Fields: AES-256-GCM, 12-byte random nonce prefixed, associated data = ``table.column``, so a
  ciphertext copied into another column does not decrypt.
- Envelope: every user has a random 32-byte data key. It is stored wrapped (AES-256-GCM) by the
  MASTER_KEY with the user id as associated data, plus the master key version on the user row.
  Rotating the master key re-wraps data keys only; field ciphertexts stay as they are.
- Search keys: HMAC-SHA256 with HMAC_KEY over the normalised value and a purpose label.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import os
import unicodedata
import uuid
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

if TYPE_CHECKING:
    from pydantic import SecretStr

    from arthashastra.config import Settings

KEY_BYTES = 32
NONCE_BYTES = 12
_TAG_BYTES = 16


class CryptoError(Exception):
    """Ciphertext is invalid, tampered, or was sealed with another key or column."""


class KeyConfigError(Exception):
    """A key is missing or malformed. The message never contains key material."""


def _check_key(key: bytes) -> None:
    if len(key) != KEY_BYTES:
        raise KeyConfigError("key must be 32 bytes")


def _seal(key: bytes, plaintext: bytes, ad: bytes) -> bytes:
    _check_key(key)
    nonce = os.urandom(NONCE_BYTES)
    return nonce + AESGCM(key).encrypt(nonce, plaintext, ad)


def _open(key: bytes, blob: bytes, ad: bytes) -> bytes:
    _check_key(key)
    if len(blob) < NONCE_BYTES + _TAG_BYTES:
        raise CryptoError("ciphertext too short")
    try:
        return AESGCM(key).decrypt(blob[:NONCE_BYTES], blob[NONCE_BYTES:], ad)
    except InvalidTag as exc:
        raise CryptoError("ciphertext failed authentication") from exc


def _column_ad(column: str) -> bytes:
    table, sep, col = column.partition(".")
    if not (table and sep and col):
        raise ValueError("column must be given as table.column")
    return column.encode()


def encrypt(key: bytes, plaintext: str, *, column: str) -> bytes:
    """Encrypt a field value for ``table.column`` with a user data key."""
    return _seal(key, plaintext.encode(), _column_ad(column))


def decrypt(key: bytes, blob: bytes, *, column: str) -> str:
    """Decrypt a value written by :func:`encrypt` for the same key and column."""
    raw = _open(key, blob, _column_ad(column))
    try:
        return raw.decode()
    except UnicodeDecodeError as exc:
        raise CryptoError("plaintext is not UTF-8") from exc


def generate_data_key() -> bytes:
    return os.urandom(KEY_BYTES)


def _wrap_ad(user_id: uuid.UUID) -> bytes:
    return b"users.wrapped_data_key:" + user_id.bytes


def wrap_data_key(master: bytes, data_key: bytes, *, user_id: uuid.UUID) -> bytes:
    return _seal(master, data_key, _wrap_ad(user_id))


def unwrap_data_key(master: bytes, wrapped: bytes, *, user_id: uuid.UUID) -> bytes:
    key = _open(master, wrapped, _wrap_ad(user_id))
    if len(key) != KEY_BYTES:
        raise CryptoError("unwrapped data key has the wrong length")
    return key


def rewrap_data_key(
    wrapped: bytes, *, old_master: bytes, new_master: bytes, user_id: uuid.UUID
) -> bytes:
    """Master key rotation: unwrap with the old master key, wrap with the new one."""
    return wrap_data_key(
        new_master, unwrap_data_key(old_master, wrapped, user_id=user_id), user_id=user_id
    )


def normalise(value: str) -> str:
    """Canonical form for search keys: NFKC, case folded, single spaces, trimmed."""
    return " ".join(unicodedata.normalize("NFKC", value).casefold().split())


def hmac_key(secret: bytes, value: str, *, purpose: str) -> bytes:
    """HMAC-SHA256 search key. ``purpose`` (for example ``users.email``) separates domains."""
    _check_key(secret)
    msg = purpose.encode() + b"\x00" + normalise(value).encode()
    return hmac.new(secret, msg, hashlib.sha256).digest()


def hash_token(secret: bytes, token: str, *, purpose: str) -> bytes:
    """HMAC-SHA256 of a high-entropy token (refresh, device, recovery code), not normalised."""
    _check_key(secret)
    return hmac.new(secret, purpose.encode() + b"\x00" + token.encode(), hashlib.sha256).digest()


def load_key(secret: SecretStr | None, name: str) -> bytes:
    """Decode a base64 32-byte key from a Docker secret."""
    if secret is None:
        raise KeyConfigError(f"{name} is not configured")
    try:
        raw = base64.b64decode(secret.get_secret_value().strip(), validate=True)
    except (binascii.Error, ValueError) as exc:
        raise KeyConfigError(f"{name} is not valid base64") from exc
    if len(raw) != KEY_BYTES:
        raise KeyConfigError(f"{name} must decode to 32 bytes")
    return raw


@dataclass(frozen=True)
class Keys:
    """Server keys loaded from Docker secrets. repr never shows key material."""

    master_keys: dict[int, bytes] = field(repr=False)
    master_version: int
    hmac: bytes = field(repr=False)
    jwt: bytes = field(repr=False)

    @classmethod
    def from_settings(cls, settings: Settings) -> Keys:
        version = settings.master_key_version
        return cls(
            master_keys={version: load_key(settings.master_key, "master_key")},
            master_version=version,
            hmac=load_key(settings.hmac_key, "hmac_key"),
            jwt=load_key(settings.jwt_key, "jwt_key"),
        )

    @classmethod
    def try_from_settings(cls, settings: Settings) -> Keys | None:
        try:
            return cls.from_settings(settings)
        except KeyConfigError:
            return None

    def wrap(self, data_key: bytes, *, user_id: uuid.UUID) -> bytes:
        return wrap_data_key(self.master_keys[self.master_version], data_key, user_id=user_id)

    def unwrap(self, wrapped: bytes, *, version: int, user_id: uuid.UUID) -> bytes:
        master = self.master_keys.get(version)
        if master is None:
            raise KeyConfigError("no master key for this key version")
        return unwrap_data_key(master, wrapped, user_id=user_id)

    def search_key(self, value: str, *, purpose: str) -> bytes:
        return hmac_key(self.hmac, value, purpose=purpose)

    def token_hash(self, token: str, *, purpose: str) -> bytes:
        return hash_token(self.hmac, token, purpose=purpose)
