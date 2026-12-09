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


def test_secret_never_in_logs(tmp_path: Path, capsys) -> None:  # type: ignore[no-untyped-def]
    import structlog

    from arthashastra.logging import configure_logging

    (tmp_path / "db_password").write_text("s3cr3t-value")
    s = Settings(_secrets_dir=str(tmp_path))  # type: ignore[call-arg]
    configure_logging()
    structlog.get_logger().info("settings_loaded", settings=repr(s), db_password=s.db_password)
    out = capsys.readouterr().out
    assert "settings_loaded" in out  # the line really was written
    assert "s3cr3t-value" not in out


def test_wildcard_origin_rejected() -> None:
    import pytest
    from pydantic import ValidationError

    with pytest.raises(ValidationError):
        Settings(allowed_origins="*")
    assert Settings(allowed_origins="https://a.in, https://b.in").cors_origins == [
        "https://a.in",
        "https://b.in",
    ]
