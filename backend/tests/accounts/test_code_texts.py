from datetime import timedelta

from app.core import clock
from app.domains.accounts.service.codes import _wait_text


def test_wait_text_counts_minutes() -> None:
    assert _wait_text(clock.now() + timedelta(seconds=30)) == "1 minute"
    assert _wait_text(clock.now() + timedelta(minutes=5)) == "5 minutes"


def test_wait_text_counts_hours() -> None:
    assert _wait_text(clock.now() + timedelta(hours=2)) == "2 hours"
    assert _wait_text(clock.now() + timedelta(hours=1)) == "1 hour"
