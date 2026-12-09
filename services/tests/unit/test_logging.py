import json

import structlog
from hypothesis import given
from hypothesis import strategies as st

from arthashastra.logging import REDACTED, REDACTED_KEYS, configure_logging, redact_processor


def test_log_redaction_hook(capsys) -> None:  # type: ignore[no-untyped-def]
    configure_logging()
    structlog.get_logger().info(
        "evt", password="hunter2", nested={"email": "a@b.in", "ok": 1}, amount_paise=100
    )
    line = json.loads(capsys.readouterr().out.strip().splitlines()[-1])
    assert line["password"] == REDACTED
    assert line["nested"] == {"email": REDACTED, "ok": 1}
    assert line["amount_paise"] == 100
    assert "hunter2" not in json.dumps(line)


@given(st.sampled_from(sorted(REDACTED_KEYS)), st.text(min_size=1))
def test_every_redacted_key_is_hidden(key: str, value: str) -> None:
    out = redact_processor(None, "info", {"event": "e", key: value})
    assert out[key] == REDACTED
