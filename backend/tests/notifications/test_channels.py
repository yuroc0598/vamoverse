import asyncio
import base64
import contextlib
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature

from app.core import settings
from app.domains.notifications.service import apns, channels

RECORDED_EMAIL_BODY = '{"from":"Vamoverse <hi@example.com>","to":["maya@example.com"],"subject":"Tést ✓","text":"Héllo & <bye>","html":"<p>Héllo</p>"}'
RECORDED_SMS_BODY = "To=%2B15550002222&From=%2B15550001111&Body=Your+Vamoverse+code+is+000000.+It+expires+in+10+minutes.+%7Etilde%7E"
RECORDED_SMS_AUTH = "Basic QUN4eHg6c2VjcmV0LXRva2Vu"
RECORDED_APNS_BODY = '{"aps":{"alert":{"title":"Hi","body":"Lesson at 5"},"badge":3,"sound":"default"},"link":"/bkg/1"}'
APNS_TOKEN = "a" * 64

_captured: list[dict[str, Any]] = []


class _Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def _handle(self) -> None:
        length = int(self.headers.get("Content-Length") or 0)
        _captured.append(
            {
                "method": self.command,
                "path": self.path,
                "headers": {k.lower(): v for k, v in self.headers.items()},
                "body": self.rfile.read(length) if length else b"",
            }
        )
        payload = b'{"ok":true}'
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    do_POST = _handle

    def log_message(self, *args: Any) -> None:
        pass


def _http_server() -> tuple[ThreadingHTTPServer, int]:
    server = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, server.server_address[1]


async def _h2_server(status: int, body: bytes, box: list[dict[str, Any]]) -> Any:
    import h2.connection
    import h2.events

    async def handle(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        config = h2.connection.H2Configuration(client_side=False, header_encoding="utf-8")
        conn = h2.connection.H2Connection(config=config)
        conn.initiate_connection()
        writer.write(conn.data_to_send())
        headers: dict[str, str] = {}
        data = b""
        try:
            while True:
                chunk = await asyncio.wait_for(reader.read(65535), timeout=15)
                if not chunk:
                    break
                for event in conn.receive_data(chunk):
                    if isinstance(event, h2.events.RequestReceived):
                        headers.update({k.lower(): v for k, v in event.headers})
                    elif isinstance(event, h2.events.DataReceived):
                        data += event.data
                        conn.acknowledge_received_data(event.flow_controlled_length, event.stream_id)
                    elif isinstance(event, h2.events.StreamEnded):
                        box.append(
                            {
                                "headers": {k: v for k, v in headers.items() if not k.startswith(":")},
                                "method": headers.get(":method"),
                                "path": headers.get(":path"),
                                "body": data,
                            }
                        )
                        conn.send_headers(event.stream_id, [(":status", str(status)), ("content-length", str(len(body)))])
                        if body:
                            conn.send_data(event.stream_id, body, end_stream=True)
                        else:
                            conn.end_stream(event.stream_id)
                writer.write(conn.data_to_send())
                await writer.drain()
        except (TimeoutError, ConnectionResetError, BrokenPipeError):
            pass
        finally:
            with contextlib.suppress(Exception):
                writer.close()

    return await asyncio.start_server(handle, "127.0.0.1", 0)


def _decode_jwt(jwt: str) -> tuple[dict[str, Any], dict[str, Any], bytes]:
    header_b64, claims_b64, sig_b64 = jwt.split(".")

    def pad(part):
        return part + "=" * (-len(part) % 4)

    return json.loads(base64.urlsafe_b64decode(pad(header_b64))), json.loads(base64.urlsafe_b64decode(pad(claims_b64))), base64.urlsafe_b64decode(pad(sig_b64))


def test_send_email_matches_recorded_typescript_request() -> None:
    settings.override({"RESEND_API_KEY": "test-resend-key", "EMAIL_FROM": "Vamoverse <hi@example.com>", "APP_URL": "http://localhost:3000"})
    _captured.clear()
    server, port = _http_server()
    seen = channels.RESEND_URL
    channels.RESEND_URL = f"http://127.0.0.1:{port}/emails"
    try:
        asyncio.run(channels.send_email({"to": "maya@example.com", "subject": "Tést ✓", "text": "Héllo & <bye>", "html": "<p>Héllo</p>"}))
    finally:
        channels.RESEND_URL = seen
        settings.override(None)
        server.shutdown()
    assert len(_captured) == 1
    got = _captured.pop()
    assert got["method"] == "POST"
    assert got["path"] == "/emails"
    assert got["headers"]["authorization"] == "Bearer test-resend-key"
    assert got["headers"]["content-type"] == "application/json"
    assert got["body"] == RECORDED_EMAIL_BODY.encode("utf-8")


def test_send_sms_matches_recorded_typescript_request() -> None:
    settings.override({"TWILIO_ACCOUNT_SID": "ACxxx", "TWILIO_AUTH_TOKEN": "secret-token", "TWILIO_FROM": "+15550001111", "NODE_ENV": "test"})
    _captured.clear()
    server, port = _http_server()
    seen = channels.TWILIO_PATH
    channels.TWILIO_PATH = f"http://127.0.0.1:{port}/2010-04-01/Accounts/{{sid}}/Messages.json"
    try:
        assert asyncio.run(channels.send_sms("+15550002222", "Your Vamoverse code is 000000. It expires in 10 minutes. ~tilde~")) is True
    finally:
        channels.TWILIO_PATH = seen
        settings.override(None)
        server.shutdown()
    assert len(_captured) == 1
    got = _captured.pop()
    assert got["method"] == "POST"
    assert got["path"] == "/2010-04-01/Accounts/ACxxx/Messages.json"
    assert got["headers"]["authorization"] == RECORDED_SMS_AUTH
    assert got["headers"]["content-type"] == "application/x-www-form-urlencoded"
    assert got["body"] == RECORDED_SMS_BODY.encode("ascii")


def _apns_settings(port: int, key_pem: str) -> dict[str, str | None]:
    return {
        "APNS_KEY_ID": "KEY123",
        "APPLE_TEAM_ID": "TEAM456",
        "APNS_TOPIC": "com.vamoverse.app",
        "APNS_PRIVATE_KEY": key_pem,
        "APNS_ORIGIN": f"http://127.0.0.1:{port}",
        "PUSH_MODE": "apns",
        "NODE_ENV": "test",
    }


def _push() -> dict[str, Any]:
    return {"token": APNS_TOKEN, "environment": "sandbox", "title": "Hi", "body": "Lesson at 5", "link": "/bkg/1", "badge": 3}


async def test_send_to_apns_matches_recorded_typescript_request() -> None:
    key = ec.generate_private_key(ec.SECP256R1())
    key_pem = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()).decode()
    box: list[dict[str, Any]] = []
    server = await _h2_server(200, b"", box)
    port = server.sockets[0].getsockname()[1]
    settings.override(_apns_settings(port, key_pem))
    try:
        assert await apns.send_to_apns(_push()) == "sent"
    finally:
        settings.override(None)
        await apns.close_apns_sessions()
        server.close()
    assert len(box) == 1
    got = box[0]
    assert got["method"] == "POST"
    assert got["path"] == f"/3/device/{APNS_TOKEN}"
    assert got["headers"]["apns-topic"] == "com.vamoverse.app"
    assert got["headers"]["apns-push-type"] == "alert"
    assert got["headers"]["apns-priority"] == "10"
    assert got["headers"]["content-type"] == "application/json"
    assert got["body"] == RECORDED_APNS_BODY.encode("utf-8")
    scheme, _, token = got["headers"]["authorization"].partition(" ")
    assert scheme == "bearer"
    header, claims, signature = _decode_jwt(token)
    assert header == {"alg": "ES256", "kid": "KEY123"}
    assert claims["iss"] == "TEAM456"
    assert len(signature) == 64
    numbers = key.public_key().public_numbers()
    assert numbers is not None
    public = ec.EllipticCurvePublicNumbers(numbers.x, numbers.y, ec.SECP256R1()).public_key()
    r, s = int.from_bytes(signature[:32], "big"), int.from_bytes(signature[32:], "big")
    head, _, _ = token.rpartition(".")
    public.verify(encode_dss_signature(r, s), head.encode(), ec.ECDSA(hashes.SHA256()))


async def test_send_to_apns_gone_and_retryable_errors() -> None:
    key = ec.generate_private_key(ec.SECP256R1())
    key_pem = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()).decode()
    for status, body, want in [(410, b'{"reason":"Unregistered"}', "gone"), (400, b'{"reason":"BadDeviceToken"}', "gone")]:
        box: list[dict[str, Any]] = []
        server = await _h2_server(status, body, box)
        settings.override(_apns_settings(server.sockets[0].getsockname()[1], key_pem))
        try:
            assert await apns.send_to_apns(_push()) == want
        finally:
            settings.override(None)
            await apns.close_apns_sessions()
            server.close()
    box = []
    server = await _h2_server(429, b'{"reason":"TooManyRequests"}', box)
    settings.override(_apns_settings(server.sockets[0].getsockname()[1], key_pem))
    try:
        try:
            await apns.send_to_apns(_push())
            raise AssertionError()
        except RuntimeError as error:
            assert str(error) == "APNs 429 TooManyRequests"
    finally:
        settings.override(None)
        await apns.close_apns_sessions()
        server.close()
