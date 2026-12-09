from pathlib import Path

from arthashastra.config import Settings


def test_settings_secret_file(tmp_path: Path) -> None:
    (tmp_path / "db_password").write_text("p@ss/word")
    (tmp_path / "master_key").write_text("abc")
    s = Settings(_secrets_dir=str(tmp_path))  # type: ignore[call-arg]
    assert s.db_password is not None and s.db_password.get_secret_value() == "p@ss/word"
    # secrets never appear in repr or in the URL host part, and are percent-encoded
    assert "p@ss" not in repr(s)
    assert "p%40ss%2Fword" in s.sqlalchemy_url
    assert s.conninfo.startswith("postgresql://")
    assert s.llm_enabled is False


def test_database_url_wins() -> None:
    s = Settings(database_url="postgresql+psycopg://a:b@h:1/d")
    assert s.sqlalchemy_url.endswith("@h:1/d")
