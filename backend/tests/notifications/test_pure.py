from datetime import UTC, datetime

from app.core import settings
from app.domains.notifications.service.dispatcher import render_email, render_sms
from app.domains.notifications.service.occurrence import timely
from app.domains.notifications.service.phone_change_notices import safe_provider_error
from app.domains.notifications.service.preferences import clock, kind_enabled, kind_preference

UTC = UTC


def test_render_sms_short() -> None:
    settings.override({"APP_URL": "http://localhost:3000"})
    try:
        assert render_sms({"title": "Hi", "body": "there", "link": None}) == "Hi. there"
        assert render_sms({"title": "Hi", "body": "there", "link": "/bkg/bkg_1"}) == "Hi. there http://localhost:3000/bkg/bkg_1"
    finally:
        settings.override(None)


def test_render_sms_truncates_at_280_units() -> None:
    settings.override({"APP_URL": "http://localhost:3000"})
    try:
        out = render_sms({"title": "T", "body": "x" * 300, "link": "/bkg/bkg_1"})
        assert len(out) == 310
        assert out.startswith("T. xxxxxxxxxxxxxxxxx")
        assert out.endswith("http://localhost:3000/bkg/bkg_1")
        assert "…" in out
    finally:
        settings.override(None)


def test_render_email_escapes_and_links() -> None:
    settings.override({"APP_URL": "http://localhost:3000"})
    try:
        out = render_email({"title": "A <b> & more", "body": "Hi there", "link": "/bkg/bkg_1"})
        assert out["subject"] == "A <b> & more"
        assert out["text"] == "Hi there\n\nhttp://localhost:3000/bkg/bkg_1\n\nVamoverse · Manage notifications in Settings."
        assert "A &lt;b&gt; &amp; more" in out["html"]
        assert 'href="http://localhost:3000/bkg/bkg_1"' in out["html"]
    finally:
        settings.override(None)


def test_safe_provider_error() -> None:
    assert safe_provider_error(RuntimeError("Twilio 400: bad")) == "twilio_400"
    assert safe_provider_error(RuntimeError("Resend 503 boom")) == "resend_503"
    assert safe_provider_error(RuntimeError("weird 123456 thing")) == "provider_error_RuntimeError"
    assert safe_provider_error("plain") == "provider_error_Error"


def test_kind_preference_table() -> None:
    assert kind_preference("payment.disputed") is None
    assert kind_preference("reminder.24h") == "reminder24h"
    assert kind_preference("reminder.2h") == "reminder2h"
    assert kind_preference("booking.invited") == "invites"
    assert kind_preference("connection.requested") == "invites"
    assert kind_preference("message.new") == "messages"
    assert kind_preference("group.added") == "groupUpdates"
    assert kind_preference("payment.reminder") == "payments"
    assert kind_preference("package.purchased") == "payments"
    assert kind_preference("session.cancelled") == "bookings"
    assert kind_preference("event.cancelled") == "bookings"
    assert kind_preference("certification.expiring") is None
    assert clock("07:00:00") == "07:00"


def test_kind_enabled() -> None:
    prefs = {"messages": False, "groupUpdates": True, "bookings": True, "payments": True, "invites": True, "reminder24h": True, "reminder2h": True}
    assert kind_enabled(prefs, "message.new") is False
    assert kind_enabled(prefs, "session.cancelled") is True
    assert kind_enabled(prefs, "certification.expiring") is True


def test_timely() -> None:
    start = datetime(2026, 12, 2, 1, 0, tzinfo=UTC)
    assert timely(start, datetime(2026, 12, 1, 1, 0, tzinfo=UTC)) is True
    assert timely(start, start) is False
    assert timely(start, datetime(2026, 12, 3, 1, 0, tzinfo=UTC)) is False
    assert timely(None, datetime(2026, 12, 1, 1, 0, tzinfo=UTC)) is False
