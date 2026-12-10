"""Shared request types."""

from __future__ import annotations

from typing import Annotated

from pydantic import StringConstraints

# Last 4 digits of an account or card (AC1.2). Anything else, including a full account
# number, is a validation error. The error handler never echoes the submitted value.
Last4 = Annotated[str, StringConstraints(strict=True, pattern=r"^[0-9]{4}$")]
