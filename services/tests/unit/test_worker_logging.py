"""Every line the worker writes is JSON, also the lines of Procrastinate, without error text."""

from __future__ import annotations

import json
import logging
from collections.abc import Iterator

import pytest

from arthashastra.agents import worker


@pytest.fixture
def root_logging() -> Iterator[None]:
    root = logging.getLogger()
    handlers, level = root.handlers[:], root.level
    yield
    root.handlers[:] = handlers
    root.setLevel(level)


def test_worker_log_lines_are_json(
    root_logging: None, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    def run_worker(**kwargs: object) -> None:
        assert kwargs == {"concurrency": 4}
        log = logging.getLogger("procrastinate.worker")
        log.info("Starting job ingest[%s]", 7)
        try:
            raise RuntimeError("SECRETDETAIL")
        except RuntimeError:
            log.exception("Side task failed")

    monkeypatch.setattr(worker.app, "run_worker", run_worker)
    worker.main()
    out = capsys.readouterr()
    assert out.err == "" and "SECRETDETAIL" not in out.out
    first, second = (json.loads(line) for line in out.out.splitlines())
    assert first["event"] == "Starting job ingest[7]" and first["level"] == "info"
    assert first["logger"] == "procrastinate.worker" and first["timestamp"]
    assert second["level"] == "error" and second["error_type"] == "RuntimeError"
