import httpx
import pytest

from app.core import db, settings
from app.domains.bookings.service.checkout import open_checkout
from app.main import app
from tests import world


async def _client() -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")


KEY = {"x-vamo-internal-key": "between-us"}


async def _bearer(api: httpx.AsyncClient, email: str) -> dict[str, str]:
    login = await api.post("/api/auth/dev", headers={"X-Vamo-Dev-Key": "test"}, json={"email": email, "verify": False})
    assert login.status_code == 200
    return {"authorization": f"Bearer {login.json()['data']['token']}"}


async def test_nobody_but_the_website_reaches_internal_calls(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("VAMO_DEV_KEY", "test")
    settings.override({"INTERNAL_SECRET": "between-us"})
    try:
        calls = [
            ("GET", "/api/internal/session", None),
            ("GET", "/api/internal/dev/payment/pay_" + "0" * 32, None),
            ("POST", "/api/internal/oauth/consent", {"clientId": "mcp_nowhere"}),
            ("POST", "/api/internal/oauth/clients", {"ids": []}),
        ]
        async with await _client() as api:
            for method, path, body in calls:
                assert (await api.request(method, path, json=body)).status_code == 404
                assert (await api.request(method, path, json=body, headers={"x-vamo-internal-key": "wrong"})).status_code == 404
                answered = await api.request(method, path, json=body, headers=KEY)
                assert answered.status_code != 404, path
    finally:
        settings.override(None)


async def test_session_tells_the_website_who_is_asking(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("VAMO_DEV_KEY", "test")
    settings.override({"INTERNAL_SECRET": "between-us"})
    try:
        player = await world.player()
        async with await _client() as api:
            assert (await api.get("/api/internal/session", headers=KEY)).json() == {"data": None}
            seen = await api.get("/api/internal/session", headers={**KEY, **await _bearer(api, player["email"])})
            assert (seen.json()["data"]["actor"]["userId"], seen.json()["data"]["via"]) == (player["userId"], "bearer")
    finally:
        settings.override(None)


async def test_consent_names_the_client_or_nothing(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("VAMO_DEV_KEY", "test")
    settings.override({"INTERNAL_SECRET": "between-us"})
    try:
        player = await world.player()
        async with await _client() as api:
            bearer = await _bearer(api, player["email"])
        async with await _client() as api:
            registered = await api.post(
                "/api/oauth/oauth2/register",
                headers={"x-forwarded-for": "10.11.12.13"},
                json={"redirect_uris": ["https://claude.ai/api/mcp/auth_callback"], "client_name": "Story", "token_endpoint_auth_method": "none"},
            )
            client_id = registered.json()["client_id"]
        async with await _client() as api:
            bearer = await _bearer(api, player["email"])
            shown = await api.post("/api/internal/oauth/consent", headers={**KEY, **bearer}, json={"clientId": client_id, "oauthQuery": None, "cookie": ""})
            assert (shown.json()["data"]["client"]["clientId"], shown.json()["data"]["redirect"]) == (client_id, None)
            assert (await api.post("/api/internal/oauth/consent", headers={**KEY, **bearer}, json={"clientId": "mcp_nowhere"})).json() == {"data": None}
        async with await _client() as api:
            assert (await api.post("/api/internal/oauth/consent", headers=KEY, json={"clientId": client_id})).json() == {"data": None}
    finally:
        settings.override(None)


async def test_client_names_come_back_by_id(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("VAMO_DEV_KEY", "test")
    settings.override({"INTERNAL_SECRET": "between-us"})
    try:
        async with await _client() as api:
            registered = await api.post(
                "/api/oauth/oauth2/register",
                headers={"x-forwarded-for": "10.11.12.13"},
                json={"redirect_uris": ["https://claude.ai/api/mcp/auth_callback"], "client_name": "Story", "token_endpoint_auth_method": "none"},
            )
            client_id = registered.json()["client_id"]
            named = await api.post("/api/internal/oauth/clients", headers=KEY, json={"ids": [client_id, "mcp_nowhere"]})
            assert (named.json()["data"][client_id]["clientName"], named.json()["data"]["mcp_nowhere"]) == ("Story", None)
    finally:
        settings.override(None)


async def test_dev_payment_describes_what_exists(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("VAMO_DEV_KEY", "test")
    settings.override({"INTERNAL_SECRET": "between-us"})
    try:
        coach = await world.coach()
        await db.db.query("UPDATE providers SET charges_enabled = true, stripe_account_id = 'acct_test' WHERE id = $1", [coach["providerId"]])
        group = await world.lesson(coach, priceCents=4000, methods=["card"])
        [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
        player = await world.player()
        booked = await world.booked(player, session["id"], method="card")
        await open_checkout(db.db, player, booked["booking"]["id"], None)
        [payment] = await db.db.query("SELECT id FROM payments WHERE booking_id = $1", [booked["booking"]["id"]])
        async with await _client() as api:
            assert (await api.get("/api/internal/dev/payment/pay_" + "0" * 32, headers=KEY)).json() == {"data": None}
            shown = await api.get(f"/api/internal/dev/payment/{payment['id']}", headers=KEY)
            assert shown.json()["data"]["payment"]["id"] == payment["id"]
    finally:
        settings.override(None)
    settings.override({"INTERNAL_SECRET": "between-us", "STRIPE_SECRET_KEY": "sk_test_x"})
    try:
        async with await _client() as api:
            assert (await api.get("/api/internal/dev/payment/pay_" + "0" * 32, headers=KEY)).status_code == 404
    finally:
        settings.override(None)
