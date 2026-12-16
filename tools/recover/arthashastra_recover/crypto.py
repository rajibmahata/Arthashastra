"""Arthashastra key handling (docs/12 section 3). Byte-for-byte the same as packages/core/src/crypto.

Blob format for every locked value: 0x01 || nonce (24) || XChaCha20-Poly1305 ciphertext.
The associated data names the purpose, so a blob cannot be used for another purpose.
"""

from __future__ import annotations

import os
import unicodedata
from dataclasses import dataclass

import nacl.bindings as sodium
from nacl.encoding import RawEncoder
from nacl.hash import blake2b
from nacl.pwhash import argon2id

VERSION = 1
KEY_BYTES = 32
NONCE_BYTES = 24
SALT_BYTES = 16
# libsodium MODERATE is 256 MB; the owner default is 64 MB with 3 passes (docs/12).
DEFAULT_OPSLIMIT = 3
DEFAULT_MEMLIMIT = 64 * 1024 * 1024
AD_DK_PASSWORD = b"arthashastra:dk:password"
AD_DK_ADMIN = b"arthashastra:dk:admin"
AD_DK_CODE = b"arthashastra:dk:code"


class CryptoError(ValueError):
    """Wrong key, damaged data or an unknown format. Never names the data."""


@dataclass(frozen=True)
class KdfParams:
    opslimit: int = DEFAULT_OPSLIMIT
    memlimit: int = DEFAULT_MEMLIMIT


@dataclass(frozen=True)
class PasswordKeys:
    auth_key: bytes
    wrap_key: bytes


def random_bytes(n: int) -> bytes:
    return os.urandom(n)


def derive_password_keys(
    password: str, salt: bytes, params: KdfParams = KdfParams()
) -> PasswordKeys:
    """Argon2id(password, salt) -> 64 bytes: auth_key (first 32) and wrap_key (last 32)."""
    if len(salt) != SALT_BYTES:
        raise CryptoError("salt must be 16 bytes")
    secret = unicodedata.normalize("NFKC", password).encode()
    out = argon2id.kdf(64, secret, salt, opslimit=params.opslimit, memlimit=params.memlimit)
    return PasswordKeys(out[:32], out[32:])


def lock(key: bytes, plaintext: bytes, ad: bytes, *, nonce: bytes | None = None) -> bytes:
    """``nonce`` is for test vectors only; leave it out everywhere else."""
    if len(key) != KEY_BYTES:
        raise CryptoError("key must be 32 bytes")
    nonce = nonce or random_bytes(NONCE_BYTES)
    body = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(plaintext, ad, nonce, key)
    return bytes([VERSION]) + nonce + body


def unlock(key: bytes, blob: bytes, ad: bytes) -> bytes:
    if len(blob) < 1 + NONCE_BYTES + 16 or blob[0] != VERSION or len(key) != KEY_BYTES:
        raise CryptoError("cannot open")
    try:
        return sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
            blob[1 + NONCE_BYTES :], ad, blob[1 : 1 + NONCE_BYTES], key
        )
    except Exception:  # noqa: BLE001 - libsodium raises several types; none may leak detail
        raise CryptoError("cannot open") from None


def sub_key(dk: bytes, label: str) -> bytes:
    """A 32 byte key for one purpose (search hashes, database key), derived from the DK."""
    return blake2b(label.encode(), digest_size=32, key=dk, encoder=RawEncoder)


def seal_to_admin(dk: bytes, admin_public: bytes) -> bytes:
    return bytes([VERSION]) + sodium.crypto_box_seal(dk, admin_public)


def unseal_from_admin(blob: bytes, admin_public: bytes, admin_secret: bytes) -> bytes:
    if not blob or blob[0] != VERSION:
        raise CryptoError("cannot open")
    try:
        return sodium.crypto_box_seal_open(blob[1:], admin_public, admin_secret)
    except Exception:  # noqa: BLE001 - libsodium raises several types; none may leak detail
        raise CryptoError("cannot open") from None


def admin_keypair() -> tuple[bytes, bytes]:
    """(public, secret)."""
    return sodium.crypto_box_keypair()
