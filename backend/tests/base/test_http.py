import httpx

from app.core import db, settings
from app.main import app

CRON = "development-only-cron_secret"


async def _client() -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")


SAME_ORIGIN = {"Sec-Fetch-Site": "same-origin"}


async def test_unknown_command_is_404(database: db.Db) -> None:
    async with await _client() as client:
        response = await client.post("/api/commands/nope.notreal", json={})
    assert response.status_code == 404
    assert response.json() == {"error": {"code": "not_found", "message": "Action not found."}}


async def test_cookie_without_json_content_type_is_forbidden(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_DEV_KEY", "test")
    async with await _client() as client:
        await client.post("/api/auth/dev", headers={"X-Vamo-Dev-Key": "test"}, json={"email": "a@example.com", "verify": False})
        response = await client.post("/api/commands/schedule.public", content="hello", headers={"Content-Type": "text/plain", **SAME_ORIGIN})
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "forbidden"


async def test_cross_origin_command_is_forbidden(database: db.Db) -> None:
    async with await _client() as client:
        response = await client.post("/api/commands/schedule.public", json={}, headers={"Origin": "https://evil.example"})
    assert response.status_code == 403


async def test_wrong_method_is_405(database: db.Db) -> None:
    async with await _client() as client:
        response = await client.get("/api/auth/signout")
    assert response.status_code == 405


async def test_cron_needs_its_secret(database: db.Db) -> None:
    async with await _client() as client:
        assert (await client.get("/api/cron/frequent")).status_code == 401
        assert (await client.get("/api/cron/frequent", headers={"Authorization": "Bearer wrong"})).status_code == 401
        response = await client.get("/api/cron/none", headers={"Authorization": f"Bearer {CRON}"})
    assert response.status_code == 404
    assert response.json() == {"error": "Unknown job"}


async def test_log_rejects_bad_batches(database: db.Db) -> None:
    settings.override({"LOG_SINK": "table"})
    async with await _client() as client:
        broken = await client.post("/api/log", content="{oops", headers={"Content-Type": "application/json"})
        assert broken.status_code == 400
        big = {"source": "web", "sessionId": "11111111-2222-3333-4444-555555555555", "events": [{"kind": "tap", "name": "n" * 70000}]}
        assert (await client.post("/api/log", json=big)).status_code == 400
        kept = await client.post(
            "/api/log", json={"source": "web", "sessionId": "11111111-2222-3333-4444-555555555555", "events": [{"kind": "tap", "name": "test.probe"}]}
        )
    assert kept.status_code == 200
    assert kept.json() == {"data": {"kept": 1}}


async def test_missing_photo_and_feed_are_plain_404(database: db.Db) -> None:
    async with await _client() as client:
        photo = await client.get("/api/photos/pho_00000000000000000000000000000000")
        feed = await client.get("/api/calendar/" + "a" * 43)
        head = await client.head("/api/calendar/" + "a" * 43)
        provider = await client.head("/api/calendar/provider/" + "f" * 64 + ".ics")
    assert photo.status_code == 404
    assert photo.headers["content-type"] == "text/plain; charset=utf-8"
    assert photo.headers["cache-control"] == "no-store"
    assert feed.status_code == 404
    assert feed.headers["content-type"] == "text/plain; charset=utf-8"
    assert head.status_code == 404
    assert head.content == b""
    assert provider.status_code == 404
    assert provider.headers["cache-control"] == "private, no-store"
    assert provider.headers["referrer-policy"] == "no-referrer"


async def test_signout_clears_the_cookie(database: db.Db) -> None:
    async with await _client() as client:
        denied = await client.post("/api/auth/signout")
        assert denied.status_code == 403
        response = await client.post("/api/auth/signout", headers=SAME_ORIGIN)
    assert response.status_code == 200
    assert response.json() == {"data": {"ok": True}}
    cookie = response.headers["set-cookie"]
    assert "vamo_session=" in cookie
    assert "Max-Age=0" in cookie
    assert "HttpOnly" in cookie
    assert "SameSite=lax" in cookie
    assert "Path=/" in cookie


async def test_dev_login_sets_cookie_and_token(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("VAMO_DEV_KEY", "test")
    async with await _client() as client:
        missing = await client.post("/api/auth/dev", json={"email": "a@example.com"})
        assert missing.status_code == 404
        bad = await client.post("/api/auth/dev", headers={"X-Vamo-Dev-Key": "test"}, json={"email": "nope"})
        assert bad.status_code == 400
        assert bad.json() == {"error": {"code": "bad_request", "message": "Enter a valid email or phone number."}}
        response = await client.post("/api/auth/dev", headers={"X-Vamo-Dev-Key": "test"}, json={"email": "a@example.com", "verify": False})
    assert response.status_code == 200
    body = response.json()["data"]
    assert body["ok"] is True
    assert len(body["token"]) > 16
    assert "vamo_session=" in response.headers["set-cookie"]


async def test_booking_calendar_needs_sign_in(database: db.Db) -> None:
    async with await _client() as client:
        response = await client.get("/api/bookings/bkg_00000000000000000000000000000000/calendar")
        head = await client.head("/api/bookings/bkg_00000000000000000000000000000000/calendar")
    assert response.status_code == 401
    assert head.status_code == 401
    assert head.content == b""


async def test_apple_association_without_team_id(database: db.Db) -> None:
    async with await _client() as client:
        response = await client.get("/.well-known/apple-app-site-association")
    assert response.status_code == 404
    assert response.json() == {"error": "Not configured"}


async def test_apple_association_with_team_id(database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("APPLE_TEAM_ID", "TEAM123")
    async with await _client() as client:
        response = await client.get("/.well-known/apple-app-site-association")
    assert response.status_code == 200
    assert response.headers["cache-control"] == "public, max-age=3600"
    body = response.json()
    assert body["webcredentials"] == {"apps": ["TEAM123.com.vamoverse.app"]}
    assert body["applinks"]["details"][0]["appIDs"] == ["TEAM123.com.vamoverse.app"]
