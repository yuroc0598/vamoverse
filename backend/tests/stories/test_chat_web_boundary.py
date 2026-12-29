import asyncio

import httpx

from app.api.web_session import web_cookie_name
from app.core import db as _db
from app.domains.accounts.service.chat_boundary import chat_boundary_of
from app.domains.accounts.service.sessions import create_session, session_for_token
from tests import world
from tests.api.people import HERE, on_the_phone, refusal
from tests.stories.conftest import OTP


async def _clinic(api: httpx.AsyncClient) -> dict:
    coach = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    dave = await world.player("Dave Chen")
    maya = await world.player("Maya Lopez")
    await world.lesson(coach, title="Doubles Clinic", audience="all", capacity=8)
    [offering] = await _db.db.query("SELECT id FROM offerings WHERE provider_id = $1 ORDER BY created_at DESC LIMIT 1", [coach["providerId"]])
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering["id"]])
    for person in (dave, maya):
        booked = await api.post("/v1/bookings", headers=await on_the_phone(person), json={"sessionId": session["id"]})
        assert booked.status_code == 201, booked.text[:200]
    opened = await api.post("/v1/threads", headers=await on_the_phone(coach), json={"offeringId": offering["id"]})
    assert opened.status_code in (200, 201), opened.text[:200]
    return {"coach": coach, "dave": dave, "maya": maya, "threadId": opened.json()["threadId"]}


async def _web(actor: dict) -> tuple:
    made = await create_session(_db.db, actor["userId"], "web")
    session = await session_for_token(_db.db, made["token"])
    assert session is not None
    headers = {"cookie": f"{web_cookie_name()}={made['token']}", "origin": HERE}
    return chat_boundary_of(session["id"]), headers, made["token"], session["id"]


async def _messages(thread_id: str) -> int:
    [row] = await _db.db.query("SELECT count(*)::int AS n FROM messages WHERE conversation_id = $1", [thread_id])
    return row["n"]


async def _notes() -> int:
    [row] = await _db.db.query("SELECT count(*)::int AS n FROM notifications")
    return row["n"]


async def _read_state(user_id: str, thread_id: str) -> str | None:
    [row] = await _db.db.query("SELECT last_read_at AS t FROM conversation_members WHERE conversation_id = $1 AND user_id = $2", [thread_id, user_id])
    return row["t"].isoformat() if row["t"] else None


async def test_verify_code_origin_decides_web_or_app(api: httpx.AsyncClient) -> None:
    web_person = await world.player("Maya Webb")
    [web_row] = await _db.db.query("SELECT phone FROM users WHERE id = $1", [web_person["userId"]])
    assert (await api.post("/v1/auth/sign-in-codes", json={"phone": web_row["phone"], "purpose": "signIn"})).status_code in (200, 201)
    web = await api.post("/v1/auth/sign-in-codes/verify", headers={"origin": HERE}, json={"phone": web_row["phone"], "code": OTP})
    assert web.status_code == 201, web.text[:200]
    assert web.json()["session"] is None
    assert f"{web_cookie_name()}=" in web.headers.get("set-cookie", "")
    api.cookies.clear()
    app_person = await world.player("Sam Webb")
    [app_row] = await _db.db.query("SELECT phone FROM users WHERE id = $1", [app_person["userId"]])
    assert (await api.post("/v1/auth/sign-in-codes", json={"phone": app_row["phone"], "purpose": "signIn"})).status_code in (200, 201)
    app = await api.post("/v1/auth/sign-in-codes/verify", json={"phone": app_row["phone"], "code": OTP})
    assert app.status_code == 201, app.text[:200]
    assert app.json()["session"]["token"] != ""
    assert app.headers.get("set-cookie") is None
    [web_kind] = await _db.db.query("SELECT kind FROM auth_sessions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1", [web_person["userId"]])
    [app_kind] = await _db.db.query("SELECT kind FROM auth_sessions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1", [app_person["userId"]])
    assert (web_kind["kind"], app_kind["kind"]) == ("web", "app")


async def test_web_page_reads_and_sends_with_its_marker(api: httpx.AsyncClient) -> None:
    w = await _clinic(api)
    marker, headers, _, _ = await _web(w["dave"])
    seen = await api.get(f"/v1/threads/{w['threadId']}/messages", headers={**headers, "X-Page-Session": marker})
    assert seen.status_code == 200, seen.text[:200]
    assert seen.json()["chatBoundary"] == marker
    before = await _messages(w["threadId"])
    sent = await api.post(f"/v1/threads/{w['threadId']}/messages", headers={**headers, "X-Page-Session": marker}, json={"body": "hello"})
    assert sent.status_code == 201, sent.text[:200]
    assert await _messages(w["threadId"]) == before + 1


async def test_malformed_markers_are_refused_before_any_write(api: httpx.AsyncClient) -> None:
    w = await _clinic(api)
    _, headers, _, _ = await _web(w["dave"])
    maya_marker, _, _, _ = await _web(w["maya"])
    other = await create_session(_db.db, w["dave"]["userId"], "web")
    other_session = await session_for_token(_db.db, other["token"])
    assert other_session is not None
    earlier = chat_boundary_of(other_session["id"])
    bads = [maya_marker, earlier, "A" * 22, "abc", "", "x" * 200]
    for bad in bads:
        before = (await _messages(w["threadId"]), await _notes(), await _read_state(w["dave"]["userId"], w["threadId"]))
        read = await api.get(f"/v1/threads/{w['threadId']}/messages", headers={**headers, "X-Page-Session": bad})
        sent = await api.post(f"/v1/threads/{w['threadId']}/messages", headers={**headers, "X-Page-Session": bad}, json={"body": "should not post"})
        assert refusal(read) == (401, "unauthorized", "session_changed"), (bad, read.text[:200])
        assert refusal(sent) == (401, "unauthorized", "session_changed"), (bad, sent.text[:200])
        assert (await _messages(w["threadId"]), await _notes(), await _read_state(w["dave"]["userId"], w["threadId"])) == before
    before = (await _messages(w["threadId"]), await _notes(), await _read_state(w["dave"]["userId"], w["threadId"]))
    assert refusal(await api.get(f"/v1/threads/{w['threadId']}/messages", headers=dict(headers))) == (401, "unauthorized", "session_changed")
    assert refusal(await api.post(f"/v1/threads/{w['threadId']}/messages", headers=dict(headers), json={"body": "should not post"})) == (
        401,
        "unauthorized",
        "session_changed",
    )
    assert (await _messages(w["threadId"]), await _notes(), await _read_state(w["dave"]["userId"], w["threadId"])) == before


async def test_stale_page_writes_nothing_and_fresh_read_position_moves(api: httpx.AsyncClient) -> None:
    w = await _clinic(api)
    maya_marker, _, _, _ = await _web(w["maya"])
    old_marker, _, _, _ = await _web(w["dave"])
    fresh_marker, fresh_headers, _, _ = await _web(w["dave"])
    assert len({maya_marker, old_marker, fresh_marker}) == 3
    posted = await api.post(f"/v1/threads/{w['threadId']}/messages", headers=await on_the_phone(w["maya"]), json={"body": "unread for dave"})
    assert posted.status_code == 201, posted.text[:200]
    before = (await _messages(w["threadId"]), await _notes(), await _read_state(w["dave"]["userId"], w["threadId"]))
    for stale in (maya_marker, old_marker):
        refused_read = await api.get(f"/v1/threads/{w['threadId']}/messages", headers={**fresh_headers, "X-Page-Session": stale})
        refused_send = await api.post(f"/v1/threads/{w['threadId']}/messages", headers={**fresh_headers, "X-Page-Session": stale}, json={"body": "stale"})
        refused_mark = await api.put(
            f"/v1/threads/{w['threadId']}/read-position", headers={**fresh_headers, "X-Page-Session": stale}, json={"throughMessageId": posted.json()["id"]}
        )
        assert refusal(refused_read) == (401, "unauthorized", "session_changed")
        assert refusal(refused_send) == (401, "unauthorized", "session_changed")
        assert refusal(refused_mark) == (401, "unauthorized", "session_changed")
    assert (await _messages(w["threadId"]), await _notes(), await _read_state(w["dave"]["userId"], w["threadId"])) == before
    marked = await api.put(
        f"/v1/threads/{w['threadId']}/read-position", headers={**fresh_headers, "X-Page-Session": fresh_marker}, json={"throughMessageId": posted.json()["id"]}
    )
    assert marked.status_code == 204, marked.text[:200]
    assert await _read_state(w["dave"]["userId"], w["threadId"]) != before[2]


async def test_web_bearer_still_needs_its_marker(api: httpx.AsyncClient) -> None:
    w = await _clinic(api)
    _, _, token, session_id = await _web(w["dave"])
    marker = chat_boundary_of(session_id)
    bearer = {"authorization": f"Bearer {token}"}
    before = await _messages(w["threadId"])
    assert refusal(await api.get(f"/v1/threads/{w['threadId']}/messages", headers=dict(bearer))) == (401, "unauthorized", "session_changed")
    assert refusal(await api.post(f"/v1/threads/{w['threadId']}/messages", headers=dict(bearer), json={"body": "no marker"})) == (
        401,
        "unauthorized",
        "session_changed",
    )
    assert await _messages(w["threadId"]) == before
    seen = await api.get(f"/v1/threads/{w['threadId']}/messages", headers={**bearer, "X-Page-Session": marker})
    assert seen.status_code == 200, seen.text[:200]
    assert seen.json()["chatBoundary"] == marker


async def test_app_session_ignores_any_marker(api: httpx.AsyncClient) -> None:
    w = await _clinic(api)
    phone = await on_the_phone(w["dave"])
    other = await create_session(_db.db, w["dave"]["userId"], "web")
    other_session = await session_for_token(_db.db, other["token"])
    assert other_session is not None
    foreign = chat_boundary_of(other_session["id"])
    for junk in (None, "junk", "x", foreign):
        headers = dict(phone) if junk is None else {**phone, "X-Page-Session": junk}
        seen = await api.get(f"/v1/threads/{w['threadId']}/messages", headers=headers)
        assert seen.status_code == 200, seen.text[:200]
        assert seen.json()["chatBoundary"] is None
    before = await _messages(w["threadId"])
    assert (
        await api.post(f"/v1/threads/{w['threadId']}/messages", headers={**phone, "X-Page-Session": "junk"}, json={"body": "from the phone"})
    ).status_code == 201
    assert (await api.post(f"/v1/threads/{w['threadId']}/messages", headers=dict(phone), json={"body": "again"})).status_code == 201
    assert await _messages(w["threadId"]) == before + 2


async def test_app_cookie_needs_no_marker(api: httpx.AsyncClient) -> None:
    w = await _clinic(api)
    made = await create_session(_db.db, w["dave"]["userId"], "app")
    headers = {"cookie": f"{web_cookie_name()}={made['token']}", "origin": HERE}
    seen = await api.get(f"/v1/threads/{w['threadId']}/messages", headers=dict(headers))
    assert seen.status_code == 200, seen.text[:200]
    assert seen.json()["chatBoundary"] is None


async def test_basic_scheme_falls_back_to_the_cookie_page(api: httpx.AsyncClient) -> None:
    w = await _clinic(api)
    marker, headers, _, _ = await _web(w["dave"])
    both = {**headers, "authorization": "Basic dXNlcjpwYXNz"}
    assert refusal(await api.get(f"/v1/threads/{w['threadId']}/messages", headers=dict(both))) == (401, "unauthorized", "session_changed")
    seen = await api.get(f"/v1/threads/{w['threadId']}/messages", headers={**both, "X-Page-Session": marker})
    assert seen.status_code == 200, seen.text[:200]


async def test_revoked_page_is_refused_with_its_own_marker(api: httpx.AsyncClient) -> None:
    w = await _clinic(api)
    marker, headers, _, session_id = await _web(w["dave"])
    await _db.db.query("UPDATE auth_sessions SET revoked_at = now() WHERE id = $1", [session_id])
    before = (await _messages(w["threadId"]), await _notes())
    assert (await api.get(f"/v1/threads/{w['threadId']}/messages", headers={**headers, "X-Page-Session": marker})).status_code == 401
    assert (await api.post(f"/v1/threads/{w['threadId']}/messages", headers={**headers, "X-Page-Session": marker}, json={"body": "revoked"})).status_code == 401
    assert (await _messages(w["threadId"]), await _notes()) == before


async def test_chat_refusal_beats_input_and_missing_thread(api: httpx.AsyncClient) -> None:
    w = await _clinic(api)
    _, headers, _, session_id = await _web(w["dave"])
    marker = chat_boundary_of(session_id)
    anon = await api.post(f"/v1/threads/{w['threadId']}/messages", json={"body": "x"})
    assert anon.status_code == 401
    assert (anon.json()["error"].get("details") or {}).get("reason") != "session_changed"
    assert refusal(await api.post(f"/v1/threads/{w['threadId']}/messages", headers=dict(headers), json={"body": ""})) == (
        401,
        "unauthorized",
        "session_changed",
    )
    invalid = await api.post(f"/v1/threads/{w['threadId']}/messages", headers={**headers, "X-Page-Session": marker}, json={"body": ""})
    assert invalid.status_code == 422
    assert invalid.json()["error"]["code"] == "invalid_input"
    missing = await api.post("/v1/threads/cnv_missing/messages", headers={**headers, "X-Page-Session": marker}, json={"body": "x"})
    assert missing.status_code == 404
    app_invalid = await api.post(
        f"/v1/threads/{w['threadId']}/messages", headers={**(await on_the_phone(w["dave"])), "X-Page-Session": "junk"}, json={"body": ""}
    )
    assert app_invalid.status_code == 422


async def test_refusal_hides_the_marker_and_marker_is_no_credential(api: httpx.AsyncClient) -> None:
    w = await _clinic(api)
    marker, headers, token, session_id = await _web(w["dave"])
    assert session_id not in marker
    assert token[:12] not in marker
    other = await create_session(_db.db, w["dave"]["userId"], "web")
    other_session = await session_for_token(_db.db, other["token"])
    assert other_session is not None
    stale = chat_boundary_of(other_session["id"])
    refused = await api.get(f"/v1/threads/{w['threadId']}/messages", headers={**headers, "X-Page-Session": stale})
    assert refusal(refused) == (401, "unauthorized", "session_changed")
    assert stale not in refused.text
    assert marker not in refused.text
    assert (await api.get("/v1/me/account", headers={"authorization": f"Bearer {marker}"})).status_code == 401
    assert (await api.get("/v1/me/account", headers={"cookie": f"{web_cookie_name()}={marker}", "origin": HERE})).status_code == 401


async def test_concurrent_valid_sends_win_and_stale_sends_write_nothing(api: httpx.AsyncClient) -> None:
    w = await _clinic(api)
    marker, headers, _, _ = await _web(w["dave"])
    other = await create_session(_db.db, w["dave"]["userId"], "web")
    other_session = await session_for_token(_db.db, other["token"])
    assert other_session is not None
    stale = chat_boundary_of(other_session["id"])
    before = await _messages(w["threadId"])
    calls = [
        api.post(f"/v1/threads/{w['threadId']}/messages", headers={**headers, "X-Page-Session": marker}, json={"body": f"valid {i}"})
        if i % 2 == 0
        else api.post(f"/v1/threads/{w['threadId']}/messages", headers={**headers, "X-Page-Session": stale}, json={"body": f"stale {i}"})
        for i in range(12)
    ]
    results = await asyncio.gather(*calls)
    for i, result in enumerate(results):
        if i % 2 == 0:
            assert result.status_code == 201, result.text[:200]
        else:
            assert refusal(result) == (401, "unauthorized", "session_changed")
    assert await _messages(w["threadId"]) == before + 6
    bodies = [r["body"] for r in await _db.db.query("SELECT body FROM messages WHERE conversation_id = $1", [w["threadId"]])]
    assert [b for b in bodies if b.startswith("stale")] == []
    assert len([b for b in bodies if b.startswith("valid")]) == 6


async def test_page_marker_matches_read_and_differs_per_session(api: httpx.AsyncClient) -> None:
    w = await _clinic(api)
    first_marker, first_headers, _, _ = await _web(w["dave"])
    second_marker, _, _, _ = await _web(w["dave"])
    maya_marker, _, _, _ = await _web(w["maya"])
    seen = await api.get(f"/v1/threads/{w['threadId']}/messages", headers={**first_headers, "X-Page-Session": first_marker})
    assert seen.status_code == 200, seen.text[:200]
    assert seen.json()["chatBoundary"] == first_marker
    assert len({first_marker, second_marker, maya_marker}) == 3
