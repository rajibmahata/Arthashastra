"""Worker entry point: ``python -m arthashastra.agents.worker``.

Used instead of ``procrastinate worker`` so that every log line is JSON. Our own events pass the
redaction list. Procrastinate lines are its message text (job ids and id arguments), without
tracebacks.
"""

from __future__ import annotations

from arthashastra.agents.app import app
from arthashastra.logging import configure_logging, json_stdlib_logging

CONCURRENCY = 4  # docs/05 runtime rule 2


def main() -> None:
    configure_logging()
    json_stdlib_logging()
    app.run_worker(concurrency=CONCURRENCY)


if __name__ == "__main__":
    main()
