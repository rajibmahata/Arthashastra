import base64
import json
from pathlib import Path

import pytest

from arthashastra_recover import cli, crypto

FAST = crypto.KdfParams(1, 8 * 1024 * 1024)
PHRASE = "a long made up passphrase"


@pytest.fixture(autouse=True)
def fast_kdf(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(cli, "KDF", FAST)
    monkeypatch.setattr(crypto, "DEFAULT_MEMLIMIT", FAST.memlimit)


def test_help_works(capsys: pytest.CaptureFixture[str]) -> None:
    with pytest.raises(SystemExit) as stop:
        cli.main(["--help"])
    assert stop.value.code == 0
    assert "keygen" in capsys.readouterr().out


def keygen(tmp_path: Path) -> tuple[Path, bytes]:
    phrase = tmp_path / "phrase.txt"
    phrase.write_text(PHRASE)
    assert (
        cli.main(["keygen", "--out", str(tmp_path / "keys"), "--passphrase-file", str(phrase)]) == 0
    )
    public = bytes.fromhex((tmp_path / "keys" / "admin_public.key").read_text().strip())
    return tmp_path / "keys", public


def test_full_recovery_round_trip(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    keys, public = keygen(tmp_path)
    capsys.readouterr()
    dk = crypto.random_bytes(32)
    blob = tmp_path / "dk_by_admin.bin"
    blob.write_bytes(crypto.seal_to_admin(dk, public))
    phrase = tmp_path / "phrase.txt"
    temp = tmp_path / "temp.txt"
    temp.write_text("Temporary-Pass-123")
    code = cli.main(["recover", "--key", str(keys / "admin_private.key"), "--blob", str(blob),
                     "--passphrase-file", str(phrase), "--temp-password-file", str(temp)])  # fmt: skip
    assert code == 0
    out = json.loads(capsys.readouterr().out)
    salt = base64.b64decode(out["kdf_salt"])
    derived = crypto.derive_password_keys(
        "Temporary-Pass-123", salt, crypto.KdfParams(**out["kdf_params"])
    )
    assert base64.b64decode(out["auth_key"]) == derived.auth_key
    opened = crypto.unlock(
        derived.wrap_key, base64.b64decode(out["dk_by_password"]), crypto.AD_DK_PASSWORD
    )
    assert opened == dk
    assert set(out) == {"kdf_salt", "kdf_params", "auth_key", "dk_by_password"}  # never the DK


def test_unseal_then_rewrap_and_generated_password(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    keys, public = keygen(tmp_path)
    dk = crypto.random_bytes(32)
    blob = tmp_path / "b.bin"
    blob.write_bytes(crypto.seal_to_admin(dk, public))
    phrase = tmp_path / "phrase.txt"
    dk_file = tmp_path / "dk.hex"
    assert cli.main(["unseal", "--key", str(keys / "admin_private.key"), "--blob", str(blob),
                     "--passphrase-file", str(phrase), "--out", str(dk_file)]) == 0  # fmt: skip
    assert bytes.fromhex(dk_file.read_text()) == dk
    capsys.readouterr()
    assert cli.main(["rewrap", "--dk-file", str(dk_file)]) == 0
    captured = capsys.readouterr()
    assert "Temporary password" in captured.err
    password = captured.err.split(": ")[1].strip()
    assert len(password) == cli.TEMP_PASSWORD_LENGTH and json.loads(captured.out)["auth_key"]


def test_refusals(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    keys, public = keygen(tmp_path)
    blob = tmp_path / "b.bin"
    blob.write_bytes(crypto.seal_to_admin(crypto.random_bytes(32), public))
    wrong = tmp_path / "wrong.txt"
    wrong.write_text("not the passphrase")
    base = ["recover", "--key", str(keys / "admin_private.key"), "--blob", str(blob)]
    assert cli.main([*base, "--passphrase-file", str(wrong)]) == 1
    assert "Wrong passphrase" in capsys.readouterr().err
    # a blob sealed to a different key
    other_pk, _ = crypto.admin_keypair()
    blob.write_bytes(crypto.seal_to_admin(crypto.random_bytes(32), other_pk))
    assert cli.main([*base, "--passphrase-file", str(tmp_path / "phrase.txt")]) == 1
    assert "not sealed to this key" in capsys.readouterr().err
    # keygen never overwrites
    again = ["keygen", "--out", str(keys), "--passphrase-file", str(tmp_path / "phrase.txt")]
    assert cli.main(again) == 1
    assert "never overwritten" in capsys.readouterr().err
