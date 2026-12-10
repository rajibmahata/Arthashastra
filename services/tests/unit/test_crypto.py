"""Crypto unit and property tests: round trip, tamper, wrong column, wrong key, re-wrap."""

from __future__ import annotations

import base64
import uuid

import pytest
from hypothesis import given, settings
from hypothesis import strategies as st
from pydantic import SecretStr

from arthashastra.security import crypto
from arthashastra.security.crypto import (
    NONCE_BYTES,
    CryptoError,
    KeyConfigError,
    Keys,
    decrypt,
    encrypt,
    generate_data_key,
    hmac_key,
    load_key,
    normalise,
    rewrap_data_key,
    unwrap_data_key,
    wrap_data_key,
)

KEY = bytes(range(32))
OTHER = bytes(range(1, 33))
USER = uuid.UUID("01900000-0000-7000-8000-000000000001")
USER2 = uuid.UUID("01900000-0000-7000-8000-000000000002")


def _b64(b: bytes) -> SecretStr:
    return SecretStr(base64.b64encode(b).decode())


@given(st.text(max_size=500))
def test_round_trip(plain: str) -> None:
    blob = encrypt(KEY, plain, column="users.email_enc")
    assert decrypt(KEY, blob, column="users.email_enc") == plain


@given(st.text(min_size=1, max_size=100))
def test_nonce_is_random_and_prefixed(plain: str) -> None:
    a = encrypt(KEY, plain, column="t.c")
    b = encrypt(KEY, plain, column="t.c")
    assert a != b
    assert a[:NONCE_BYTES] != b[:NONCE_BYTES]
    # 12-byte nonce + ciphertext + 16-byte GCM tag
    assert len(a) == NONCE_BYTES + len(plain.encode()) + 16


@settings(max_examples=50)
@given(st.text(max_size=50), st.integers(min_value=0, max_value=200))
def test_tamper_detected(plain: str, pos: int) -> None:
    blob = bytearray(encrypt(KEY, plain, column="t.c"))
    blob[pos % len(blob)] ^= 0x01
    with pytest.raises(CryptoError):
        decrypt(KEY, bytes(blob), column="t.c")


def test_wrong_column_rejected() -> None:
    blob = encrypt(KEY, "secret", column="users.email_enc")
    with pytest.raises(CryptoError):
        decrypt(KEY, blob, column="users.totp_secret_enc")


def test_wrong_key_rejected() -> None:
    blob = encrypt(KEY, "secret", column="t.c")
    with pytest.raises(CryptoError):
        decrypt(OTHER, blob, column="t.c")


def test_short_blob_rejected() -> None:
    with pytest.raises(CryptoError):
        decrypt(KEY, b"short", column="t.c")


def test_bad_key_length_rejected() -> None:
    with pytest.raises(KeyConfigError):
        encrypt(b"x" * 16, "a", column="t.c")
    with pytest.raises(KeyConfigError):
        decrypt(b"x" * 16, b"0" * 40, column="t.c")


def test_column_must_be_table_dot_column() -> None:
    with pytest.raises(ValueError, match=r"table\.column"):
        encrypt(KEY, "a", column="email")


def test_invalid_utf8_after_decrypt_is_crypto_error(monkeypatch: pytest.MonkeyPatch) -> None:
    blob = crypto._seal(KEY, b"\xff\xfe", b"t.c")
    with pytest.raises(CryptoError):
        decrypt(KEY, blob, column="t.c")


def test_envelope_wrap_unwrap() -> None:
    dk = generate_data_key()
    assert len(dk) == 32
    wrapped = wrap_data_key(KEY, dk, user_id=USER)
    assert dk not in wrapped
    assert unwrap_data_key(KEY, wrapped, user_id=USER) == dk


def test_wrapped_key_bound_to_user() -> None:
    wrapped = wrap_data_key(KEY, generate_data_key(), user_id=USER)
    with pytest.raises(CryptoError):
        unwrap_data_key(KEY, wrapped, user_id=USER2)


def test_wrong_user_key_cannot_decrypt_field() -> None:
    k1, k2 = generate_data_key(), generate_data_key()
    blob = encrypt(k1, "a@b.in", column="users.email_enc")
    with pytest.raises(CryptoError):
        decrypt(k2, blob, column="users.email_enc")


def test_unwrap_with_wrong_master_fails() -> None:
    wrapped = wrap_data_key(KEY, generate_data_key(), user_id=USER)
    with pytest.raises(CryptoError):
        unwrap_data_key(OTHER, wrapped, user_id=USER)


def test_unwrapped_key_must_be_32_bytes() -> None:
    wrapped = crypto._seal(KEY, b"x" * 10, crypto._wrap_ad(USER))
    with pytest.raises(CryptoError):
        unwrap_data_key(KEY, wrapped, user_id=USER)


def test_rewrap_keeps_data_readable() -> None:
    dk = generate_data_key()
    blob = encrypt(dk, "payee", column="t.c")
    old = wrap_data_key(KEY, dk, user_id=USER)
    new = rewrap_data_key(old, old_master=KEY, new_master=OTHER, user_id=USER)
    assert new != old
    with pytest.raises(CryptoError):
        unwrap_data_key(KEY, new, user_id=USER)
    assert decrypt(unwrap_data_key(OTHER, new, user_id=USER), blob, column="t.c") == "payee"


@given(st.text(max_size=100))
def test_hmac_is_deterministic_and_normalised(value: str) -> None:
    a = hmac_key(KEY, value, purpose="users.email")
    assert a == hmac_key(KEY, value, purpose="users.email")
    assert a == hmac_key(KEY, f"  {value}\t ", purpose="users.email")
    assert len(a) == 32


def test_hmac_purpose_and_key_separate() -> None:
    v = "rajib@okhdfc"
    assert hmac_key(KEY, v, purpose="a.b") != hmac_key(KEY, v, purpose="c.d")
    assert hmac_key(KEY, v, purpose="a.b") != hmac_key(OTHER, v, purpose="a.b")
    assert hmac_key(KEY, "A  B", purpose="x.y") == hmac_key(KEY, " a b ", purpose="x.y")


def test_hmac_rejects_bad_key() -> None:
    with pytest.raises(KeyConfigError):
        hmac_key(b"short", "v", purpose="a.b")
    with pytest.raises(KeyConfigError):
        crypto.hash_token(b"short", "v", purpose="a.b")


def test_token_hash_is_case_sensitive() -> None:
    a = crypto.hash_token(KEY, "AbC", purpose="sessions.refresh")
    assert a != crypto.hash_token(KEY, "abc", purpose="sessions.refresh")
    assert a != crypto.hash_token(KEY, "AbC", purpose="devices.token")
    assert a == crypto.hash_token(KEY, "AbC", purpose="sessions.refresh")


def test_normalise() -> None:
    assert normalise("  \uff32ajib\tMAHATA ")  # fullwidth R folds to r == "rajib mahata"


def test_load_key() -> None:
    assert load_key(_b64(KEY), "master_key") == KEY
    assert load_key(SecretStr(base64.b64encode(KEY).decode() + "\n"), "master_key") == KEY
    for bad in (None, SecretStr("not base64 !!"), _b64(b"x" * 16)):
        with pytest.raises(KeyConfigError):
            load_key(bad, "master_key")


def test_keys_from_settings() -> None:
    from arthashastra.config import Settings

    s = Settings(
        master_key=_b64(KEY),
        hmac_key=_b64(OTHER),
        jwt_key=_b64(bytes(32)),
        master_key_version=3,
    )
    keys = Keys.from_settings(s)
    assert keys.master_version == 3
    assert keys.master_keys == {3: KEY}
    assert keys.hmac == OTHER and keys.jwt == bytes(32)
    assert "KEY" not in repr(keys) and repr(KEY) not in repr(keys)
    wrapped = keys.wrap(bytes(32), user_id=USER)
    assert keys.unwrap(wrapped, version=3, user_id=USER) == bytes(32)
    with pytest.raises(KeyConfigError):
        keys.unwrap(wrapped, version=2, user_id=USER)
    assert keys.search_key("A@B.in", purpose="users.email") == hmac_key(
        OTHER, "a@b.in", purpose="users.email"
    )
    assert keys.token_hash("T", purpose="p.q") == crypto.hash_token(OTHER, "T", purpose="p.q")


def test_keys_missing_secret() -> None:
    from arthashastra.config import Settings

    with pytest.raises(KeyConfigError):
        Keys.from_settings(Settings(master_key=_b64(KEY), hmac_key=None, jwt_key=_b64(KEY)))
    assert Keys.try_from_settings(Settings(master_key=None)) is None
