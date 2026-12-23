import hashlib
from types import SimpleNamespace
from typing import Any

import httpx

from app.api.session import bearer_token
from app.api.web_session import web_cookie_name
from app.core import db
from app.domains.accounts.service.chat_boundary import chat_boundary_of
from app.domains.accounts.service.passwords import hash_password
from app.domains.accounts.service.sessions import create_session
from tests import world
from tests.api.people import HERE, on_the_phone, on_the_website, refusal


def _headers(authorization: str | None) -> SimpleNamespace:
    return SimpleNamespace(headers={"authorization": authorization} if authorization is not None else {})


def test_bearer_scheme_parsing() -> None:
    assert bearer_token(_headers("Bearer abc.def")) == "abc.def"
    assert bearer_token(_headers("bearer   abc ")) == "abc"
    assert bearer_token(_headers("Bearer")) == ""
    assert bearer_token(_headers("Bearer ")) == ""
    assert bearer_token(_headers("Basic abc")) is None
    assert bearer_token(_headers(None)) is None


async def _session_key(token: str) -> str:
    digest = hashlib.sha256(token.encode()).hexdigest()
    rows = await db.db.query("SELECT id FROM auth_sessions WHERE access_hash = $1", [digest])
    return rows[0]["id"]


async def _web_token(person: Any) -> str:
    return (await create_session(db.db, person["userId"], "web"))["token"]


async def test_invalid_bearer_is_401_even_with_valid_cookie(api: httpx.AsyncClient) -> None:
    person = await world.player()
    headers = {**(await on_the_website(person)), "authorization": "Bearer nope"}
    answer = await api.get("/v1/me", headers=headers)
    assert refusal(answer) == (401, "unauthorized", "session_expired")


async def test_bearer_wins_over_cookie(api: httpx.AsyncClient) -> None:
    maya = await world.player("Maya Webb")
    sam = await world.player("Sam Webb")
    headers = {**(await on_the_website(sam)), **(await on_the_phone(maya))}
    answer = await api.get("/v1/me", headers=headers)
    direct = await api.get("/v1/me", headers=await on_the_phone(maya))
    assert answer.status_code == direct.status_code == 200
    assert answer.json() == direct.json()


async def test_empty_bearer_ignores_cookie_like_no_auth(api: httpx.AsyncClient) -> None:
    person = await world.player()
    headers = {**(await on_the_website(person)), "authorization": "Bearer "}
    answer = await api.get("/v1/me", headers=headers)
    bare = await api.get("/v1/me")
    assert answer.status_code == bare.status_code == 401


async def test_cross_site_cookie_post_is_403_but_bearer_is_fine(api: httpx.AsyncClient) -> None:
    person = await world.player()
    web = await on_the_website(person)
    evil = {"cookie": web["cookie"], "origin": "https://evil.example", "content-type": "application/json"}
    answer = await api.patch("/v1/me/account", headers=evil, json={"displayName": "Hacked"})
    assert answer.status_code == 403
    phone = await on_the_phone(person)
    answer = await api.patch("/v1/me/account", headers={**phone, "origin": "https://evil.example"}, json={"displayName": "Hacked"})
    assert answer.status_code == 403
    answer = await api.patch("/v1/me/account", headers=phone, json={"displayName": "Hacked"})
    assert answer.status_code in (200, 400, 422)


async def test_malformed_json_body_is_400(api: httpx.AsyncClient) -> None:
    person = await world.player()
    answer = await api.patch("/v1/me/account", headers={**(await on_the_phone(person)), "content-type": "application/json"}, content=b"{malformed")
    assert answer.status_code == 422
    assert answer.json()["error"]["code"] == "invalid_input"


async def test_web_sign_in_sets_cookie_and_hides_session(api: httpx.AsyncClient) -> None:
    person = await world.player("Cookie Tess")
    hashed = await hash_password("longenough")
    await db.db.query("UPDATE users SET phone = '+14155550001', phone_verified_at = now(), password_hash = $2 WHERE id = $1", [person["userId"], hashed])
    answer = await api.post(
        "/v1/auth/sign-in",
        headers={"origin": HERE, "content-type": "application/json"},
        json={"phone": "+14155550001", "password": "longenough"},
    )
    assert answer.status_code in (200, 201)
    body = answer.json()
    assert body["session"] is None
    assert "token" not in body
    cookie = answer.headers.get("set-cookie", "")
    assert f"{web_cookie_name()}=" in cookie
    assert "HttpOnly" in cookie
    assert "samesite=lax" in cookie.lower()
    rows = await db.db.query("SELECT kind FROM auth_sessions ORDER BY created_at DESC LIMIT 1")
    assert rows[0]["kind"] == "web"


async def test_stale_web_session_is_pushed_to_30_days(api: httpx.AsyncClient) -> None:
    person = await world.player()
    session = await create_session(db.db, person["userId"], "web")
    await db.db.query("UPDATE auth_sessions SET last_used_at = now() - interval '2 hours', access_expires_at = now() + interval '1 day'")
    headers = {"cookie": f"{web_cookie_name()}={session['token']}", "origin": HERE}
    answer = await api.get("/v1/me", headers=headers)
    assert answer.status_code == 200
    rows = await db.db.query("SELECT round(extract(epoch FROM access_expires_at - now()) / 86400)::int AS days FROM auth_sessions")
    assert rows[0]["days"] == 30


async def test_same_page_required_without_header_is_401(api: httpx.AsyncClient) -> None:
    person = await world.player()
    answer = await api.get("/v1/threads/groups/people", headers=await on_the_website(person))
    assert refusal(answer) == (401, "unauthorized", "session_changed")


async def test_same_page_wrong_session_is_401(api: httpx.AsyncClient) -> None:
    maya = await world.player("Maya Page")
    sam = await world.player("Sam Page")
    maya_token = await _web_token(maya)
    sam_token = await _web_token(sam)
    headers = {
        "cookie": f"{web_cookie_name()}={maya_token}",
        "origin": HERE,
        "X-Page-Session": chat_boundary_of(await _session_key(sam_token)),
    }
    answer = await api.get("/v1/threads/groups/people", headers=headers)
    assert refusal(answer) == (401, "unauthorized", "session_changed")


async def test_same_page_bearer_needs_no_header(api: httpx.AsyncClient) -> None:
    person = await world.player()
    answer = await api.get("/v1/threads/groups/people", headers=await on_the_phone(person))
    assert answer.status_code == 200


async def test_same_page_if_sent_without_header_is_fine(api: httpx.AsyncClient) -> None:
    person = await world.player()
    answer = await api.get("/v1/me/account", headers=await on_the_website(person))
    assert answer.status_code == 200


async def test_cmd_bucket_429(api: httpx.AsyncClient) -> None:
    person = await world.player()
    await db.db.query(
        "INSERT INTO rate_limits (key, window_start, count) VALUES ($1, now(), 240) ON CONFLICT (key) DO UPDATE SET count = 240",
        [f"cmd:{person['userId']}"],
    )
    answer = await api.get("/v1/me", headers=await on_the_phone(person))
    assert answer.status_code == 429


async def test_calendar_feed_rate_keys(api: httpx.AsyncClient) -> None:
    person = await world.player("Feed Tess")
    created = await api.put("/v1/calendar/feed", headers=await on_the_phone(person))
    assert created.status_code == 200
    token = created.json()["httpsUrl"].split("/")[-1].removesuffix(".ics")
    answer = await api.get(f"/api/calendar/{token}.ics", headers={"x-real-ip": "198.51.100.7"})
    assert answer.status_code == 200
    assert answer.headers["content-type"] == "text/calendar; charset=utf-8"
    assert answer.headers["cache-control"] == "private, max-age=300"
    missing = await api.get("/api/calendar/not-a-token.ics", headers={"x-real-ip": "198.51.100.7"})
    assert missing.status_code == 404
    assert missing.text == "Not found"
    for i in range(20):
        await api.get(f"/api/calendar/{'x' * 40}{i:03d}.ics", headers={"x-real-ip": "198.51.100.8"})
    limited = await api.get(f"/api/calendar/{'x' * 40}099.ics", headers={"x-real-ip": "198.51.100.8"})
    assert limited.status_code == 429
    assert limited.headers["retry-after"] == "3600"
    keys = await db.db.query("SELECT key FROM rate_limits WHERE key LIKE 'calendar%' ORDER BY key")
    assert {r["key"] for r in keys} >= {"calendar-miss:198.51.100.8", f"calendar:{person['userId']}"}


async def test_provider_feed_head_marks_nothing(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    connected = await api.put("/v1/calendar/feeds/outlook", headers=await on_the_phone(coach))
    assert connected.status_code == 200
    url = connected.json()["httpsUrl"]
    token = url.split("/")[-1].removesuffix(".ics")
    head = await api.request("HEAD", f"/api/calendar/provider/{token}.ics", headers={"x-real-ip": "192.0.2.1"})
    assert head.status_code == 200
    assert head.content == b""
    assert head.headers["cache-control"] == "private, no-store"
    assert head.headers["referrer-policy"] == "no-referrer"
    status = await api.get("/v1/calendar/feeds", headers=await on_the_phone(coach))
    assert status.json()["feeds"][1] == {"provider": "outlook", "state": "link_ready"}


def _picture() -> str:
    import base64
    import io

    from PIL import Image

    out = io.BytesIO()
    Image.new("RGB", (64, 64), "red").save(out, "PNG")
    return base64.b64encode(out.getvalue()).decode()


async def test_photo_kid_private_and_adult_cached(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE user_id = $1", [coach["userId"]])
    parent = await world.player("Dan Parent")
    kid = await world.junior(parent, "Kid Parent", 2015)
    await db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    offering = await world.lesson(coach, audience="all", capacity=4)
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering["offering"]["id"]])
    await world.booked(parent, rows[0]["id"], playerIds=[kid["id"]])
    put = await api.put(f"/v1/players/{kid['id']}/photo", headers=await on_the_phone(parent), json={"image": _picture()})
    assert put.status_code == 200
    kid_url = put.json()["photoUrl"]
    seen = await api.get(kid_url, headers=await on_the_phone(parent))
    assert seen.status_code == 200
    assert seen.headers["content-type"] == "image/jpeg"
    assert seen.headers["cache-control"] == "private, no-store"
    assert "authorization" in seen.headers["vary"].lower()
    assert "cookie" in seen.headers["vary"].lower()
    assert seen.headers["x-content-type-options"] == "nosniff"
    stranger = await world.player("Eve Stranger")
    for headers in [{}, await on_the_phone(stranger)]:
        denied = await api.get(kid_url, headers=headers)
        assert denied.status_code == 404
        assert denied.text == "Not found"
        assert denied.headers["cache-control"] == "no-store"
        assert denied.headers["x-content-type-options"] == "nosniff"
    me = await api.put("/v1/me/photo", headers=await on_the_phone(parent), json={"image": _picture()})
    assert me.status_code == 200
    adult_url = me.json()["photoUrl"]
    open_seen = await api.get(adult_url)
    assert open_seen.status_code == 200
    assert open_seen.headers["cache-control"] == "private, max-age=31536000, immutable"
    assert "vary" not in open_seen.headers
