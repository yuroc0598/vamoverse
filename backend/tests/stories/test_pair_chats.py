import httpx
import pytest

from app.core import db
from app.core.errors import AppError
from tests import world
from tests.stories.conftest import keyed
from tests.stories.people import book, coach, player, player_id
from tests.stories.test_players_search import connect_pair


async def send(api: httpx.AsyncClient, headers: dict, thread_id: str, body: str) -> httpx.Response:
    return await api.post(f"/v1/threads/{thread_id}/messages", headers=keyed(headers), json={"body": body})


async def read_thread(api: httpx.AsyncClient, headers: dict, thread_id: str) -> dict:
    read = await api.get(f"/v1/threads/{thread_id}/messages", headers=headers)
    assert read.status_code == 200, read.text[:200]
    return read.json()["thread"]


async def test_pair_chat_one_thread_no_limits(api: httpx.AsyncClient, database: db.Db) -> None:
    maya, maya_headers = await player("Maya")
    dana, dana_headers = await player("Dana")
    first = await api.post("/v1/threads", headers=keyed(maya_headers), json={"userId": dana["userId"]})
    assert first.status_code == 201, first.text[:200]
    thread_id = await connect_pair(api, maya_headers, dana, dana_headers)
    assert first.json()["threadId"] == thread_id
    again = await api.post("/v1/threads", headers=keyed(dana_headers), json={"userId": maya["userId"]})
    assert again.json()["threadId"] == thread_id
    same = await api.post("/v1/threads", headers=keyed(maya_headers), json={"userId": dana["userId"]})
    assert same.json()["threadId"] == thread_id
    for body in ["Hi Dana", "see maya.com", "Saturday?", "Hello?"]:
        sent = await send(api, maya_headers, thread_id, body)
        assert sent.status_code == 201, sent.text[:200]
    threads = await api.get("/v1/threads", headers=dana_headers)
    assert threads.json()["items"][0]["id"] == thread_id
    assert threads.json()["items"][0]["kind"] == "pair"
    assert threads.json()["items"][0]["title"] == "Maya"
    assert threads.json()["items"][0]["swipeLeft"] == "delete"
    assert threads.json()["items"][0]["providerId"] is None
    threads = await api.get("/v1/threads", headers=maya_headers)
    assert threads.json()["items"][0]["title"] == "Dana"
    assert (await read_thread(api, dana_headers, thread_id))["title"] == "Maya"
    assert (await read_thread(api, dana_headers, thread_id))["canBlock"] is True
    assert (await read_thread(api, dana_headers, thread_id))["blocked"] is False
    assert (await read_thread(api, dana_headers, thread_id))["bookThemIn"] is None


async def test_pair_report_then_block(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("VAMO_REPORT_V3", "0")
    maya, maya_headers = await player("Maya")
    dana, dana_headers = await player("Dana")
    thread_id = await connect_pair(api, maya_headers, dana, dana_headers)
    assert (await send(api, maya_headers, thread_id, "Hi")).status_code == 201
    reported = await api.post(f"/v1/threads/{thread_id}/report", headers=keyed(dana_headers), json={"reason": "Spam"})
    assert reported.status_code == 204, reported.text[:200]
    assert await db.db.query("SELECT provider_id, reported_user_id FROM message_reports") == [{"provider_id": None, "reported_user_id": maya["userId"]}]
    assert await db.db.query("SELECT 1 FROM user_blocks") == []
    assert (await send(api, maya_headers, thread_id, "Hello?")).status_code == 201
    blocked = await api.put(f"/v1/threads/{thread_id}/block", headers=dana_headers)
    assert blocked.status_code == 204, blocked.text[:200]
    stopped = await send(api, maya_headers, thread_id, "Hello?")
    assert stopped.status_code == 403, stopped.text[:200]
    assert stopped.json()["error"]["message"] == "You can’t message Dana."
    assert (await read_thread(api, maya_headers, thread_id))["blocked"] is True
    assert (await read_thread(api, maya_headers, thread_id))["canBlock"] is False
    assert (await read_thread(api, maya_headers, thread_id))["cantSend"] == "You can’t message Dana."
    dana_view = await read_thread(api, dana_headers, thread_id)
    assert dana_view["blocked"] is True and dana_view["canBlock"] is True
    assert dana_view["cantSend"] == "You blocked Maya. You can’t message, book or invite each other."
    restart = await api.post("/v1/threads", headers=keyed(maya_headers), json={"userId": dana["userId"]})
    assert restart.status_code == 403, restart.text[:200]
    await api.delete(f"/v1/threads/{thread_id}/block", headers=maya_headers)
    still = await send(api, maya_headers, thread_id, "Hello?")
    assert still.status_code == 403, still.text[:200]
    lifted = await api.delete(f"/v1/threads/{thread_id}/block", headers=dana_headers)
    assert lifted.status_code == 204, lifted.text[:200]
    assert (await send(api, dana_headers, thread_id, "Sorry, hi")).status_code == 201


async def test_coach_player_direct_thread(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Alex Rivera")
    maya, maya_headers = await player("Maya")
    thread_id = await connect_pair(api, teacher_headers, maya, maya_headers)
    assert (await read_thread(api, teacher_headers, thread_id))["kind"] == "direct"
    assert (await read_thread(api, teacher_headers, thread_id))["title"] == "Maya"
    via_provider = await api.post("/v1/threads", headers=keyed(maya_headers), json={"providerId": teacher["providerId"]})
    assert via_provider.json()["threadId"] == thread_id
    via_user = await api.post("/v1/threads", headers=keyed(maya_headers), json={"userId": teacher["userId"]})
    assert via_user.json()["threadId"] == thread_id
    via_coach = await api.post("/v1/threads", headers=keyed(teacher_headers), json={"userId": maya["userId"]})
    assert via_coach.json()["threadId"] == thread_id
    for body in ["Hi Maya", "alexrivera.com", "Want a lesson?", "Hello?"]:
        assert (await send(api, teacher_headers, thread_id, body)).status_code == 201


async def test_player_report_block_coach(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("VAMO_REPORT_V3", "0")
    teacher, teacher_headers = await coach("Alex Rivera")
    maya, maya_headers = await player("Maya")
    thread_id = await connect_pair(api, teacher_headers, maya, maya_headers)
    assert (await send(api, teacher_headers, thread_id, "Hi Maya")).status_code == 201
    assert (await read_thread(api, maya_headers, thread_id))["canBlock"] is True
    assert (await read_thread(api, maya_headers, thread_id))["blocked"] is False
    reported = await api.post(f"/v1/threads/{thread_id}/report", headers=keyed(maya_headers), json={"reason": "Pushy"})
    assert reported.status_code == 204, reported.text[:200]
    assert await db.db.query("SELECT reported_user_id FROM message_reports") == [{"reported_user_id": teacher["userId"]}]
    assert await db.db.query("SELECT 1 FROM user_blocks") == []
    assert (await send(api, teacher_headers, thread_id, "Hello?")).status_code == 201
    blocked = await api.put(f"/v1/threads/{thread_id}/block", headers=maya_headers)
    assert blocked.status_code == 204, blocked.text[:200]
    stopped = await send(api, teacher_headers, thread_id, "Hello?")
    assert stopped.status_code == 403, stopped.text[:200]
    assert stopped.json()["error"]["message"] == "You can’t write to Maya. Booked lessons stay on the calendar."
    coach_view = await read_thread(api, teacher_headers, thread_id)
    assert coach_view["blocked"] is True and coach_view["canBlock"] is True and coach_view["iBlocked"] is False
    maya_view = await read_thread(api, maya_headers, thread_id)
    assert maya_view["cantSend"] == "You reported Alex Rivera. You can’t message, book or invite each other."
    restart = await api.post("/v1/threads", headers=keyed(teacher_headers), json={"userId": maya["userId"]})
    assert restart.status_code == 403, restart.text[:200]
    lifted = await api.delete(f"/v1/threads/{thread_id}/block", headers=maya_headers)
    assert lifted.status_code == 204, lifted.text[:200]
    assert (await send(api, teacher_headers, thread_id, "Sorry")).status_code == 201


async def test_blocked_family_stops_coach_booking_and_invites(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Alex Rivera")
    group = await world.lesson(teacher, title="Clinic", capacity=4)
    later = await world.lesson(teacher, title="Later", capacity=4, startTime="08:00")
    maya, maya_headers = await player("Maya")
    maya_player = await _player_id(maya["userId"])
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    await book(api, maya, row["id"])
    started = await api.post("/v1/threads", headers=keyed(maya_headers), json={"providerId": teacher["providerId"]})
    thread_id = started.json()["threadId"]
    assert (await send(api, maya_headers, thread_id, "Hi")).status_code == 201
    blocked = await api.put(f"/v1/threads/{thread_id}/block", headers=maya_headers)
    assert blocked.status_code == 204, blocked.text[:200]
    maya_view = await read_thread(api, maya_headers, thread_id)
    assert maya_view["blocked"] is True and maya_view["canBlock"] is True and maya_view["iBlocked"] is True
    coach_view = await read_thread(api, teacher_headers, thread_id)
    assert coach_view["blocked"] is True and coach_view["canBlock"] is True and coach_view["iBlocked"] is False

    try:
        await world.lesson(teacher, kind="private", title="Maya", capacity=1, startTime="10:00", forPlayerId=maya_player)
    except AppError as refused_private:
        assert refused_private.message == "Connect with Maya first."
    else:
        raise AssertionError("private lesson for a blocked player went through")
    [other] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [later["offering"]["id"]])
    added = await api.post(f"/v1/coach/sessions/{other['id']}/players", headers=keyed(teacher_headers), json={"playerId": maya_player})
    assert added.status_code == 403, added.text[:200]
    assert added.json()["error"]["message"] == "This isn’t available right now."
    invited = await api.post("/v1/coach/invites", headers=keyed(teacher_headers), json={"playerIds": [maya_player], "offeringId": group["offering"]["id"]})
    assert invited.status_code == 201, invited.text[:300]
    assert invited.json()["sent"] == 0
    coach_blocked = await api.put(f"/v1/threads/{thread_id}/block", headers=teacher_headers)
    assert coach_blocked.status_code == 204, coach_blocked.text[:200]
    assert (await read_thread(api, teacher_headers, thread_id))["iBlocked"] is True


async def test_coach_blocked_by_coach(api: httpx.AsyncClient, database: db.Db) -> None:
    a, a_headers = await coach("Alex Rivera")
    b, b_headers = await coach("Bea Stone")
    thread_id = await connect_pair(api, b_headers, a, a_headers)
    blocked = await api.put(f"/v1/threads/{thread_id}/block", headers=a_headers)
    assert blocked.status_code == 204, blocked.text[:200]
    refused = await api.post("/v1/threads", headers=keyed(b_headers), json={"providerId": a["providerId"]})
    assert refused.status_code == 403, refused.text[:200]
    assert refused.json()["error"]["message"] == "This isn’t available right now."
    assert refused.json()["error"]["details"]["reason"] == "blocked_pair"
    reverse = await api.post("/v1/threads", headers=keyed(a_headers), json={"providerId": b["providerId"]})
    assert reverse.status_code == 403, reverse.text[:200]


async def test_pair_chat_no_leave_show_name_but_hide(api: httpx.AsyncClient, database: db.Db) -> None:
    _, maya_headers = await player("Maya")
    dana, dana_headers = await player("Dana")
    thread_id = await connect_pair(api, maya_headers, dana, dana_headers)
    leave = await api.post(f"/v1/threads/{thread_id}/leave", headers=keyed(maya_headers))
    assert leave.status_code == 400, leave.text[:200]
    show = await api.put(f"/v1/threads/{thread_id}/show-name", headers=maya_headers, json={"show": True})
    assert show.status_code == 400, show.text[:200]
    hidden = await api.post(f"/v1/threads/{thread_id}/hide", headers=keyed(dana_headers))
    assert hidden.status_code == 204, hidden.text[:200]
    threads = await api.get("/v1/threads", headers=dana_headers)
    assert threads.json()["items"] == []
    assert (await send(api, maya_headers, thread_id, "Still there?")).status_code == 201
    threads = await api.get("/v1/threads", headers=dana_headers)
    assert [t["id"] for t in threads.json()["items"]] == [thread_id]


async def _player_id(user_id: str) -> str:

    return await player_id(user_id)


async def test_plain_self_block_carries_no_pair_blocked(api: httpx.AsyncClient, database: db.Db) -> None:
    _maya, maya_headers = await player("Maya")
    dana, dana_headers = await player("Dana")
    thread_id = await connect_pair(api, maya_headers, dana, dana_headers)
    assert (await send(api, maya_headers, thread_id, "Hi")).status_code == 201
    assert (await api.put(f"/v1/threads/{thread_id}/block", headers=dana_headers)).status_code == 204
    assert "pairBlocked" not in await read_thread(api, dana_headers, thread_id)
    assert "pairBlocked" not in await read_thread(api, maya_headers, thread_id)
