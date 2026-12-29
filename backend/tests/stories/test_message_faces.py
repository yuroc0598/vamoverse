import httpx

from app.core import db as _db
from app.domains.connections.service.connections import accept_request, request_connection
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people as help

ALEX = "https://img.example/alex.png"
MAYA = "https://img.example/maya.png"
FRAN = "https://img.example/fran.png"


async def _world(api: httpx.AsyncClient) -> dict:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    coach = await on_the_phone(teacher)
    maya = await world.player("Maya Chen")
    dana = await world.player("Dana Cruz")
    fran = await world.player("Fran Lee")
    await _db.db.query("UPDATE users SET avatar_url = $2 WHERE id = $1", [teacher["userId"], ALEX])
    await _db.db.query("UPDATE users SET avatar_url = $2 WHERE id = $1", [maya["userId"], MAYA])
    await _db.db.query("UPDATE users SET avatar_url = $2 WHERE id = $1", [fran["userId"], FRAN])
    await _db.db.query("UPDATE users SET find_visibility = 'everyone' WHERE id = $1", [fran["userId"]])
    lesson = await world.lesson(teacher, title="Clinic", capacity=10, priceCents=0, audience="all")
    session = await help.session_id(lesson["offering"]["id"])
    await help.book(api, maya, session)
    direct = (await api.post("/v1/threads", headers=await on_the_phone(maya), json={"providerId": teacher["providerId"]})).json()["threadId"]
    asked = await request_connection(_db.db, maya, fran["userId"], None)
    await accept_request(_db.db, fran, asked["requestId"])
    pair = (await api.post("/v1/threads", headers=await on_the_phone(maya), json={"userId": fran["userId"]})).json()["threadId"]
    await api.post(f"/v1/threads/{direct}/messages", headers=await on_the_phone(maya), json={"body": "Hi coach"})
    await api.post(f"/v1/threads/{direct}/messages", headers=coach, json={"body": "Hi Maya"})
    await api.post(f"/v1/threads/{pair}/messages", headers=await on_the_phone(maya), json={"body": "Hi Fran"})
    await api.post(f"/v1/threads/{pair}/messages", headers=await on_the_phone(fran), json={"body": "Hi Maya, it is Fran"})
    [slug] = await _db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    maya_id = await help.player_id(maya["userId"])
    return {
        "teacher": teacher,
        "coach": coach,
        "maya": maya,
        "dana": dana,
        "fran": fran,
        "direct": direct,
        "pair": pair,
        "slug": slug["slug"],
        "maya_id": maya_id,
    }


async def _rows(api: httpx.AsyncClient, headers, thread_id: str) -> list:
    seen = await api.get(f"/v1/threads/{thread_id}/messages", headers=headers)
    assert seen.status_code == 200, seen.text[:300]
    return [m for m in seen.json()["messages"] if m["kind"] == "text"]


def _by_body(rows: list, body: str) -> dict:
    return next(r for r in rows if r["body"] == body)


async def test_faces_show_peer_portrait_handle_and_target(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    maya_view = await _rows(api, await on_the_phone(w["maya"]), w["direct"])
    assert _by_body(maya_view, "Hi Maya")["mine"] is False
    assert _by_body(maya_view, "Hi Maya")["senderName"] == "Alex Rivera"
    assert _by_body(maya_view, "Hi Maya")["senderPhotoUrl"] == ALEX
    assert _by_body(maya_view, "Hi Maya")["senderProfile"] == {"type": "provider", "slug": w["slug"]}
    assert _by_body(maya_view, "Hi coach")["mine"] is True
    assert _by_body(maya_view, "Hi coach")["senderPhotoUrl"] == MAYA
    coach_view = await _rows(api, w["coach"], w["direct"])
    assert _by_body(coach_view, "Hi coach")["senderProfile"] == {"type": "person", "playerId": w["maya_id"]}
    assert _by_body(coach_view, "Hi Maya")["senderPhotoUrl"] == ALEX
    pair_view = await _rows(api, await on_the_phone(w["maya"]), w["pair"])
    assert _by_body(pair_view, "Hi Maya, it is Fran")["senderPhotoUrl"] == FRAN
    assert _by_body(pair_view, "Hi Maya, it is Fran")["senderProfile"] == {"type": "account", "userId": w["fran"]["userId"]}
    assert _by_body(pair_view, "Hi Fran")["senderPhotoUrl"] == MAYA


async def test_faces_drop_once_blocked_but_keep_labels(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    assert (await api.put(f"/v1/threads/{w['direct']}/block", headers=w["coach"], json={})).status_code == 204
    assert (await api.put(f"/v1/threads/{w['pair']}/block", headers=await on_the_phone(w["maya"]), json={})).status_code == 204
    for who, thread, peer_body, mine_body, peer_name in [
        (w["maya"], w["direct"], "Hi Maya", "Hi coach", "Alex Rivera"),
        (w["teacher"], w["direct"], "Hi coach", "Hi Maya", "Maya Chen"),
        (w["maya"], w["pair"], "Hi Maya, it is Fran", "Hi Fran", "Fran Lee"),
        (w["fran"], w["pair"], "Hi Fran", "Hi Maya, it is Fran", "Maya Chen"),
    ]:
        rows = await _rows(api, await on_the_phone(who), thread)
        peer = _by_body(rows, peer_body)
        assert peer["mine"] is False
        assert peer["senderName"] == peer_name
        assert peer["senderPhotoUrl"] is None
        assert peer["senderUsername"] is None
        assert peer["senderProfile"] is None
        assert peer["senderShownAs"] == "real"
        assert _by_body(rows, mine_body)["senderPhotoUrl"] is not None


async def test_group_sender_projection_keeps_real_and_alias(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    lesson = await world.lesson(w["teacher"], title="Clinic", capacity=10, priceCents=0, audience="all", startTime="10:00")
    group = (await api.post("/v1/threads", headers=w["coach"], json={"offeringId": lesson["offering"]["id"]})).json()["threadId"]
    session = await help.session_id(lesson["offering"]["id"])
    await help.book(api, w["maya"], session)
    await api.post(f"/v1/threads/{group}/messages", headers=w["coach"], json={"body": "Welcome all"})
    await api.post(f"/v1/threads/{group}/messages", headers=await on_the_phone(w["maya"]), json={"body": "Thanks coach"})
    rows = await _rows(api, await on_the_phone(w["maya"]), group)
    assert next(r for r in rows if r["body"] == "Welcome all")["senderPhotoUrl"] == ALEX
    assert next(r for r in rows if r["body"] == "Welcome all")["senderShownAs"] == "real"
    assert next(r for r in rows if r["body"] == "Welcome all")["senderProfile"] == {"type": "provider", "slug": w["slug"]}
    assert next(r for r in rows if r["body"] == "Thanks coach")["mine"] is True
    coach_rows = await _rows(api, w["coach"], group)
    assert next(r for r in coach_rows if r["body"] == "Thanks coach")["senderShownAs"] == "real"
    assert next(r for r in coach_rows if r["body"] == "Thanks coach")["senderPhotoUrl"] == MAYA
    await help.book(api, w["dana"], session)
    dana_rows = await _rows(api, await on_the_phone(w["dana"]), group)
    assert next(r for r in dana_rows if r["body"] == "Thanks coach")["senderShownAs"] == "alias"
    assert next(r for r in dana_rows if r["body"] == "Thanks coach")["senderPhotoUrl"] is None
    assert next(r for r in dana_rows if r["body"] == "Thanks coach")["senderProfile"] is None


async def test_read_position_through_unknown_message_is_not_found(api: httpx.AsyncClient) -> None:

    w = await _world(api)
    maya = await on_the_phone(w["maya"])
    denied = await api.put(f"/v1/threads/{w['direct']}/read-position", headers=maya, json={"throughMessageId": "msg_missing"})
    assert refusal(denied)[0:2] == (404, "not_found")


async def test_blocked_and_reported_pair_thread_shows_pair_blocked(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    maya = await on_the_phone(w["maya"])
    assert (await api.put(f"/v1/threads/{w['pair']}/block", headers=maya, json={})).status_code == 204
    assert (await api.post(f"/v1/threads/{w['pair']}/report", headers=maya, json={"reason": "Spam"})).status_code == 204
    view = (await api.get(f"/v1/threads/{w['pair']}/messages", headers=maya)).json()["thread"]
    assert view["pairBlocked"] is True


async def _hit_rows(api: httpx.AsyncClient, headers: dict, thread_id: str, text: str) -> list:
    found = await api.post(f"/v1/threads/{thread_id}/search", headers=headers, json={"q": text})
    assert found.status_code == 200, found.text[:300]
    [item] = [i for i in found.json()["items"] if i["text"] == text]
    window = await api.get(f"/v1/threads/{thread_id}/search-hits/{item['messageId']}", headers=headers)
    assert (window.status_code, window.json()["anchorId"]) == (200, item["messageId"])
    return [m for m in window.json()["messages"] if m["kind"] == "text"]


async def test_search_hit_window_shows_the_same_faces_as_a_read(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    maya_phone = await on_the_phone(w["maya"])
    maya_id = await help.player_id(w["maya"]["userId"])
    for rows in (await _rows(api, maya_phone, w["direct"]), await _hit_rows(api, maya_phone, w["direct"], "Hi Maya")):
        assert _by_body(rows, "Hi Maya")["senderPhotoUrl"] == ALEX
        assert _by_body(rows, "Hi Maya")["senderProfile"] == {"type": "provider", "slug": w["slug"]}
        assert _by_body(rows, "Hi coach")["mine"] is True
        assert _by_body(rows, "Hi coach")["senderPhotoUrl"] == MAYA
    for rows in (await _rows(api, w["coach"], w["direct"]), await _hit_rows(api, w["coach"], w["direct"], "Hi coach")):
        assert _by_body(rows, "Hi coach")["senderProfile"] == {"type": "person", "playerId": maya_id}
        assert _by_body(rows, "Hi Maya")["senderPhotoUrl"] == ALEX
    for rows in (await _rows(api, maya_phone, w["pair"]), await _hit_rows(api, maya_phone, w["pair"], "Hi Maya, it is Fran")):
        assert _by_body(rows, "Hi Maya, it is Fran")["senderPhotoUrl"] == FRAN
        assert _by_body(rows, "Hi Maya, it is Fran")["senderProfile"] == {"type": "account", "userId": w["fran"]["userId"]}
        assert _by_body(rows, "Hi Fran")["senderPhotoUrl"] == MAYA


async def test_search_hit_window_drops_faces_once_blocked_like_a_read(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    assert (await api.put(f"/v1/threads/{w['direct']}/block", headers=w["coach"], json={})).status_code == 204
    assert (await api.put(f"/v1/threads/{w['pair']}/block", headers=await on_the_phone(w["maya"]), json={})).status_code == 204
    for who, thread, peer_body, mine_body, peer_name in [
        (w["maya"], w["direct"], "Hi Maya", "Hi coach", "Alex Rivera"),
        (w["teacher"], w["direct"], "Hi coach", "Hi Maya", "Maya Chen"),
        (w["maya"], w["pair"], "Hi Maya, it is Fran", "Hi Fran", "Fran Lee"),
        (w["fran"], w["pair"], "Hi Fran", "Hi Maya, it is Fran", "Maya Chen"),
    ]:
        phone = await on_the_phone(who)
        for rows in (await _rows(api, phone, thread), await _hit_rows(api, phone, thread, peer_body)):
            peer = _by_body(rows, peer_body)
            assert peer["mine"] is False
            assert peer["senderName"] == peer_name
            assert peer["senderPhotoUrl"] is None
            assert peer["senderUsername"] is None
            assert peer["senderProfile"] is None
            assert peer["senderShownAs"] == "real"
            assert _by_body(rows, mine_body)["senderPhotoUrl"] is not None


async def _tables() -> dict:
    return {
        name: await _db.db.query(sql)
        for name, sql in [
            ("messages", "SELECT * FROM messages t ORDER BY t::text"),
            ("notifications", "SELECT * FROM notifications t ORDER BY t::text"),
            ("connections", "SELECT * FROM connections t ORDER BY t::text"),
            ("requests", "SELECT * FROM connection_requests t ORDER BY t::text"),
            ("payments", "SELECT * FROM payments t ORDER BY t::text"),
        ]
    }


async def test_message_read_writes_nothing_and_keeps_the_sender_shape(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    maya_phone = await on_the_phone(w["maya"])
    first = _by_body(await _rows(api, maya_phone, w["direct"]), "Hi Maya")
    for key in ("senderName", "senderPhotoUrl", "senderProfile", "senderShownAs", "senderUsername"):
        assert key in first
    before = await _tables()
    await _rows(api, maya_phone, w["direct"])
    assert await _tables() == before
