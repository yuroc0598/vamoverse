import re
from datetime import UTC, datetime

from app.domains.notifications.service.ics import event_invite, ics_text, sessions_invite

SESSION = {
    "id": "ses_1",
    "offeringId": "off_1",
    "providerId": "pro_1",
    "providerUserId": "usr_1",
    "providerSlug": "alex-rivera",
    "providerName": "Alex Rivera",
    "kind": "private",
    "title": "Private lesson",
    "description": None,
    "discipline": None,
    "audience": "all",
    "visibility": "public",
    "startsAt": datetime(2026, 12, 26, 1, 0, tzinfo=UTC),
    "endsAt": datetime(2026, 12, 26, 2, 0, tzinfo=UTC),
    "timezone": "America/Los_Angeles",
    "capacity": 1,
    "priceCents": 8000,
    "methods": ["card"],
    "cardTiming": None,
    "takesCards": True,
    "acceptsCredits": False,
    "levelSystem": None,
    "levelMin": None,
    "levelMax": None,
    "levelTiers": None,
    "status": "scheduled",
    "oneTime": True,
    "offeringStatus": "active",
    "started": False,
    "cancelReason": None,
    "courtStatus": "unknown",
    "courtConfirmation": None,
    "courtId": None,
    "locationName": "Central Park",
    "locationAddress": "59th St",
    "locationNote": None,
    "courtBookingUrl": None,
    "courtBookingNote": None,
    "note": "Bring water",
    "seatsTaken": 0,
    "waitlistCount": 0,
    "requestedCount": 0,
    "invitedCount": 0,
    "eventId": None,
    "optionId": None,
    "eventTitle": None,
    "cancelWindowHours": 24,
    "lateCancelFeePct": 0,
    "noShowFeePct": 0,
}


def test_ics_text_escapes() -> None:
    assert ics_text("a\\b\nc,d;e\x01f") == "a\\\\b\\nc\\,d\\;ef"
    assert ics_text("plain") == "plain"
    assert ics_text("a\r\nb\rc") == "a\\nb\\nc"


def test_sessions_invite_structure() -> None:
    out = sessions_invite([{"session": SESSION, "uid": "bkg_1", "url": "http://localhost:3000/bkg/bkg_1"}])
    assert out.startswith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Vamoverse//Sessions//EN\r\nCALSCALE:GREGORIAN\r\nMETHOD:PUBLISH\r\n")
    assert out.endswith("END:VCALENDAR\r\n")
    assert "UID:bkg_1@vamoverse.app" in out
    assert "DTSTART:20261226T010000Z" in out
    assert "DTEND:20261226T020000Z" in out
    assert "SUMMARY:Private lesson · Alex Rivera" in out
    assert "LOCATION:Central Park\\, 59th St" in out
    assert "Bring water" in out
    assert "STATUS:CONFIRMED" in out
    assert re.search(r"DTSTAMP:\d{8}T\d{6}Z", out)


def test_sessions_invite_cancelled() -> None:
    out = sessions_invite([{"session": {**SESSION, "status": "cancelled"}, "uid": "bkg_1", "url": "http://x/y"}], cancelled=True)
    assert "METHOD:CANCEL" in out
    assert "STATUS:CANCELLED" in out


def test_fold_wraps_long_lines() -> None:
    out = sessions_invite([{"session": {**SESSION, "title": "x" * 200}, "uid": "bkg_1", "url": "http://x/y"}])
    for line in out.split("\r\n"):
        assert len(line.encode("utf-16-le")) // 2 <= 74


def test_event_invite_structure() -> None:
    out = event_invite(
        {"id": "evt_1", "title": "Winter Cup", "organizer": "Alex Rivera", "location": "Park, Court 1", "url": "http://x/e/evt_1"},
        [
            {
                "id": "evd_1",
                "startsAt": datetime(2026, 12, 26, 1, 0, tzinfo=UTC),
                "endsAt": datetime(2026, 12, 26, 2, 0, tzinfo=UTC),
                "status": "scheduled",
            }
        ],
        uid="reg_1",
    )
    assert "UID:reg_1-evd_1@vamoverse.app" in out
    assert "SUMMARY:Winter Cup · Alex Rivera" in out
    assert "LOCATION:Park\\, Court 1" in out
    assert "METHOD:PUBLISH" in out


def test_event_invite_cancelled_day() -> None:
    out = event_invite(
        {"id": "evt_1", "title": "Winter Cup", "organizer": "Alex", "location": None, "url": "http://x/e"},
        [
            {
                "id": "evd_1",
                "startsAt": datetime(2026, 12, 26, 1, 0, tzinfo=UTC),
                "endsAt": datetime(2026, 12, 26, 2, 0, tzinfo=UTC),
                "status": "cancelled",
            }
        ],
        uid="reg_1",
    )
    assert "SUMMARY:Cancelled: Winter Cup · Alex" in out
    assert "STATUS:CANCELLED" in out
    assert "LOCATION:" not in out
