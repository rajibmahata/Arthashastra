"""Procrastinate app. One module per agent, listed in ``import_paths`` so the worker has them."""

from __future__ import annotations

import procrastinate

from arthashastra.config import get_settings

app = procrastinate.App(
    connector=procrastinate.PsycopgConnector(conninfo=get_settings().conninfo),
    import_paths=[
        "arthashastra.agents.ingest",
        "arthashastra.agents.parse",
        "arthashastra.agents.dedup",
        "arthashastra.agents.reconcile",
        "arthashastra.agents.classify",
        "arthashastra.agents.housekeeping",
        "arthashastra.agents.queue_monitor",
    ],
)
