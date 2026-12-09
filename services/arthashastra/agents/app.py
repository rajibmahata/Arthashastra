"""Procrastinate app. Agents (tasks) are added from M3 on, one module per agent."""

from __future__ import annotations

import procrastinate

from arthashastra.config import get_settings

app = procrastinate.App(
    connector=procrastinate.PsycopgConnector(conninfo=get_settings().conninfo),
    import_paths=[],
)
