import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

import pytest as _pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec

from app.core import db as _db
from app.core import settings
from app.domains.notifications.service import apns, channels
from app.domains.notifications.service.channels import send_push, send_sms
from app.domains.notifications.service.occurrence import current_start
from app.domains.notifications.service.outbox import enqueue
from app.domains.notifications.service.reminders import starts_day_word
from app.shared.time_base import parse
from tests.notifications.test_channels import _h2_server


class _Fail(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def _handle(self) -> None:
        length = int(self.headers.get("Content-Length") or 0)
        if length:
            self.rfile.read(length)
        payload = b'{"error": true}'
        self.send_response(400)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    do_POST = _handle

    def log_message(self, *args: Any) -> None:
        pass


def _failing_server() -> tuple[ThreadingHTTPServer, int]:
    server = ThreadingHTTPServer(("127.0.0.1", 0), _Fail)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, server.server_address[1]


async def test_email_provider_error_raises() -> None:

    settings.override({"RESEND_API_KEY": "k", "EMAIL_FROM": "Vamoverse <hi@example.com>", "APP_URL": "http://localhost:3000"})
    server, port = _failing_server()
    seen = channels.RESEND_URL
    channels.RESEND_URL = f"http://127.0.0.1:{port}/emails"
    try:
        try:
            await channels.send_email({"to": "maya@example.com", "subject": "t", "text": "b", "html": "<p>b</p>"})
        except RuntimeError as error:
            assert str(error).startswith("Resend 400:")
        else:
            raise AssertionError("accepted a 400")
    finally:
        channels.RESEND_URL = seen
        settings.override(None)
        server.shutdown()


async def test_sms_provider_error_raises_and_off_is_false() -> None:

    settings.override({"NODE_ENV": "production"})
    try:
        assert await send_sms("+15550002222", "hi") is False
    finally:
        settings.override(None)
    settings.override({"TWILIO_ACCOUNT_SID": "ACxxx", "TWILIO_AUTH_TOKEN": "t", "TWILIO_FROM": "+15550001111", "NODE_ENV": "test"})
    server, port = _failing_server()
    seen = channels.TWILIO_PATH
    channels.TWILIO_PATH = f"http://127.0.0.1:{port}/x"
    try:
        try:
            await send_sms("+15550002222", "hi")
        except RuntimeError as error:
            assert str(error).startswith("Twilio 400:")
        else:
            raise AssertionError("accepted a 400")
    finally:
        channels.TWILIO_PATH = seen
        settings.override(None)
        server.shutdown()


async def test_push_apns_branch_delegates(monkeypatch: object) -> None:

    async def fake(push: dict) -> str:
        assert push["badge"] == 3
        return "sent"

    settings.override({"PUSH_MODE": "apns"})
    try:
        _pytest.MonkeyPatch().setattr(channels, "send_to_apns", fake)
        assert await send_push({"token": "ab" * 32, "environment": "sandbox", "title": "t", "body": "b", "link": None, "badge": 3}) == "sent"
    finally:
        settings.override(None)


async def test_apns_unconfigured_raises() -> None:
    settings.override({"APNS_KEY_ID": None, "PUSH_MODE": "apns", "NODE_ENV": "test"})
    try:
        try:
            await apns.send_to_apns({"token": "ab" * 32, "environment": "sandbox", "title": "t", "body": "b", "link": None, "badge": 0})
        except RuntimeError as error:
            assert str(error) == "APNs is not configured"
        else:
            raise AssertionError("sent without keys")
        try:
            apns._provider_token()
        except RuntimeError as error:
            assert str(error) == "APNs is not configured"
        else:
            raise AssertionError("minted without keys")
    finally:
        settings.override(None)


async def test_apns_bad_body_and_expired_token() -> None:

    key = ec.generate_private_key(ec.SECP256R1())
    pem = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()).decode()

    async def run(status: int, body: bytes) -> str:

        box: list[dict[str, Any]] = []
        server = await _h2_server(status, body, box)
        port = server.sockets[0].getsockname()[1]
        settings.override(
            {
                "APNS_KEY_ID": "KEY123",
                "APPLE_TEAM_ID": "TEAM456",
                "APNS_TOPIC": "com.vamoverse.app",
                "APNS_PRIVATE_KEY": pem,
                "APNS_ORIGIN": f"http://127.0.0.1:{port}",
                "PUSH_MODE": "apns",
                "NODE_ENV": "test",
            }
        )
        try:
            return await apns.send_to_apns({"token": "ab" * 32, "environment": "sandbox", "title": "t", "body": "b", "link": None, "badge": 0})
        finally:
            settings.override(None)
            await apns.close_apns_sessions()
            server.close()

    try:
        await run(500, b"<html>oops</html>")
    except RuntimeError as error:
        assert str(error) == "APNs 500"
    else:
        raise AssertionError("accepted a 500")
    apns.reset_provider_token()
    assert apns._cached is None
    try:
        await run(403, b'{"reason":"ExpiredProviderToken"}')
    except RuntimeError as error:
        assert str(error) == "APNs 403 ExpiredProviderToken"
    else:
        raise AssertionError("accepted a 403")
    assert apns._cached is None


def test_parse_and_string_datetimes() -> None:

    assert parse("2026-12-08T09:00:00Z").isoformat() == "2026-12-08T09:00:00+00:00"
    assert parse("2026-12-08T09:00:00").isoformat() == "2026-12-08T09:00:00+00:00"

    assert starts_day_word("2026-11-30T03:00:00Z", "America/Los_Angeles", parse("2026-11-29T16:00:00Z")) == "Today"


async def test_current_start_rejects_empty_reference() -> None:

    assert await current_start(None, {"kind": "reminder.2h", "dedupeKey": "reminder2h:"}) is None
    assert await current_start(None, {"kind": "message.new", "dedupeKey": "message:c1"}) is None


async def test_seed_silent_skips_enqueue(database: object) -> None:

    settings.override({"VAMO_SEED_SILENT": "1"})
    try:
        before = await _db.db.query("SELECT count(*)::int AS n FROM notifications")
        await enqueue(_db.db, {"userId": "usr_x", "kind": "booking.confirmed", "title": "t", "body": "b"})
        assert await _db.db.query("SELECT count(*)::int AS n FROM notifications") == before
    finally:
        settings.override(None)


async def test_apns_session_reused_and_close_is_idempotent() -> None:
    first = apns._sessions()
    assert apns._sessions() is first
    await apns.close_apns_sessions()
    await apns.close_apns_sessions()
    assert apns._client is None
