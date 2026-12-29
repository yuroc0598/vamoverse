from datetime import UTC, datetime

from app.domains.payments.service import claim_checks


def _row(**over) -> dict:
    base = {
        "playerName": "Mia Kim",
        "payerName": "Dave Kim",
        "startsAt": datetime(2026, 12, 26, 17, 0, 0, tzinfo=UTC),
        "timezone": "America/Los_Angeles",
        "title": "Winter Camp",
    }
    base.update(over)
    return base


def test_what_text_branches() -> None:
    assert claim_checks._what_text(_row()) == "Mia’s lesson on Sat, Dec 26"
    assert claim_checks._what_text(_row(startsAt=None)) == "Mia’s Winter Camp"
    own = claim_checks._what_text(_row(playerName="Dave Kim", payerName="Dave Kim"))
    assert "Dec" in own or "26" in own
