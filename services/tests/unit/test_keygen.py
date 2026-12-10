import base64
from pathlib import Path

import pytest

from arthashastra.security import keygen


def test_creates_all_keys(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    d = tmp_path / "secrets"
    assert keygen.main(["--dir", str(d)]) == 0
    for name in keygen.KEY_NAMES:
        assert len(base64.b64decode((d / name).read_text())) == 32
    out = capsys.readouterr().out
    # key material is written to the file only, never printed
    for name in keygen.KEY_NAMES:
        assert (d / name).read_text() not in out


def test_refuses_to_overwrite(tmp_path: Path) -> None:
    (tmp_path / "master_key").write_text("existing")
    assert keygen.main(["--dir", str(tmp_path), "master_key", "jwt_key"]) == 1
    assert (tmp_path / "master_key").read_text() == "existing"
    assert (tmp_path / "jwt_key").exists()
    assert not (tmp_path / "hmac_key").exists()


def test_unknown_name(tmp_path: Path) -> None:
    with pytest.raises(SystemExit):
        keygen.main(["--dir", str(tmp_path), "db_password"])


def test_keys_are_unique() -> None:
    assert keygen.generate_key() != keygen.generate_key()
