import json
from pathlib import Path

import pytest

from arthashastra_recover import crypto as c

VECTORS = json.loads((Path(__file__).parents[3] / "fixtures" / "crypto-vectors.json").read_text())
K = VECTORS["kdf"]
PARAMS = c.KdfParams(K["opslimit"], K["memlimit"])
DK = bytes.fromhex(VECTORS["dk"])
NONCE = bytes.fromhex(VECTORS["nonce"])


def test_vector_password_keys() -> None:
    keys = c.derive_password_keys(K["password"], bytes.fromhex(K["salt"]), PARAMS)
    assert keys.auth_key.hex() == K["auth_key"] and keys.wrap_key.hex() == K["wrap_key"]
    assert keys.auth_key != keys.wrap_key


def test_vector_wrapped_dk_and_record() -> None:
    wrap = bytes.fromhex(K["wrap_key"])
    assert c.lock(wrap, DK, c.AD_DK_PASSWORD, nonce=NONCE).hex() == VECTORS["dk_by_password"]
    assert c.unlock(wrap, bytes.fromhex(VECTORS["dk_by_password"]), c.AD_DK_PASSWORD) == DK
    rec = VECTORS["record"]
    assert (
        c.lock(DK, rec["plaintext"].encode(), rec["ad"].encode(), nonce=NONCE).hex() == rec["blob"]
    )


def test_vector_sub_keys_and_admin_seal() -> None:
    assert c.sub_key(DK, "search").hex() == VECTORS["sub_keys"]["search"]
    assert c.sub_key(DK, "database").hex() == VECTORS["sub_keys"]["database"]
    a = VECTORS["admin"]
    opened = c.unseal_from_admin(
        bytes.fromhex(a["dk_by_admin"]), bytes.fromhex(a["public"]), bytes.fromhex(a["secret"])
    )
    assert opened == DK


def test_password_is_normalised() -> None:
    salt = bytes(16)
    p = c.KdfParams(1, 8 * 1024 * 1024)
    assert c.derive_password_keys("é", salt, p) == c.derive_password_keys("é", salt, p)


def test_wrong_key_wrong_purpose_and_damage_are_refused() -> None:
    key = c.random_bytes(32)
    blob = c.lock(key, b"secret", c.AD_DK_PASSWORD)
    assert c.unlock(key, blob, c.AD_DK_PASSWORD) == b"secret"
    for bad_key, data, ad in (
        (c.random_bytes(32), blob, c.AD_DK_PASSWORD),
        (key, blob, c.AD_DK_ADMIN),
        (key, blob[:-1] + bytes([blob[-1] ^ 1]), c.AD_DK_PASSWORD),
        (key, b"\x02" + blob[1:], c.AD_DK_PASSWORD),
        (key, b"", c.AD_DK_PASSWORD),
    ):
        with pytest.raises(c.CryptoError):
            c.unlock(bad_key, data, ad)


def test_two_locks_of_the_same_data_differ() -> None:
    key = c.random_bytes(32)
    assert c.lock(key, b"x", b"ad") != c.lock(key, b"x", b"ad")


def test_seal_needs_the_right_admin_key() -> None:
    pk, sk = c.admin_keypair()
    other_pk, other_sk = c.admin_keypair()
    blob = c.seal_to_admin(DK, pk)
    assert c.unseal_from_admin(blob, pk, sk) == DK
    with pytest.raises(c.CryptoError):
        c.unseal_from_admin(blob, other_pk, other_sk)


def test_bad_inputs() -> None:
    with pytest.raises(c.CryptoError):
        c.derive_password_keys("x", b"short")
    with pytest.raises(c.CryptoError):
        c.lock(b"short", b"x", b"ad")
