from datetime import datetime

from app.domains.notifications.service.ics import event_invite, sessions_invite


def test_stamps_accept_iso_strings() -> None:
    out = sessions_invite(
        [
            {
                "session": {
                    "title": "Private lesson",
                    "providerName": "Alex Rivera",
                    "startsAt": "2026-12-26T01:00:00Z",
                    "endsAt": "2026-12-26T02:00:00Z",
                    "locationName": None,
                    "locationAddress": None,
                    "locationNote": None,
                    "note": None,
                },
                "uid": "bkg_9",
                "url": "http://x/bkg/bkg_9",
            }
        ]
    )
    assert "DTSTART:20261226T010000Z" in out
    assert "DTEND:20261226T020000Z" in out


def test_naive_datetimes_read_as_utc() -> None:

    out = event_invite(
        {"id": "evt_9", "title": "Winter Cup", "organizer": "Alex", "location": None, "url": "http://x/e"},
        [{"id": "evd_9", "startsAt": datetime(2026, 12, 26, 1, 0), "endsAt": datetime(2026, 12, 26, 2, 0), "status": "scheduled"}],
        uid="reg_9",
    )
    assert "DTSTART:20261226T010000Z" in out
    assert "DTEND:20261226T020000Z" in out
