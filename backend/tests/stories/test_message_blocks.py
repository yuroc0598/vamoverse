import httpx
import pytest

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people as help
from tests.stories.conftest import keyed


async def _verified(name: str = "Alex Rivera") -> tuple[dict, dict]:
    teacher = await world.coach(name)
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    return teacher, await on_the_phone(teacher)


async def _session_with_booking(api: httpx.AsyncClient, teacher: dict, person: dict, start_time: str, player_id: str | None = None) -> str:
    lesson = await world.lesson(teacher, capacity=4, startTime=start_time, audience="all", priceCents=0)
    session = await help.session_id(lesson["offering"]["id"])
    body = {"playerIds": [player_id]} if player_id else {}
    await help.book(api, person, session, **body)
    return session


async def _direct(api: httpx.AsyncClient, coach, player_id: str) -> str:
    done = await api.post("/v1/threads", headers=keyed(coach), json={"playerId": player_id})
    assert done.status_code == 201, done.text[:300]
    return done.json()["threadId"]


async def _world(api: httpx.AsyncClient) -> dict:
    coach, coach_headers = await _verified()
    hitter, hitter_headers = await _verified("Sam Hitter")
    await _db.db.query("UPDATE providers SET offers_hitting = true WHERE id = $1", [hitter["providerId"]])
    dave = await world.player("Dave Kim")
    [kid] = await help.kids(dave, ("Noah Kim",))
    maya = await world.player("Maya Chen")
    maya_id = await help.player_id(maya["userId"])
    await _session_with_booking(api, coach, maya, "09:00")
    t1 = await _direct(api, coach_headers, maya_id)
    await _session_with_booking(api, coach, dave, "11:00", player_id=kid["id"])
    t2 = await _direct(api, coach_headers, kid["id"])
    await _session_with_booking(api, hitter, maya, "13:00")
    t3 = await _direct(api, hitter_headers, maya_id)
    return {
        "coach": coach,
        "coach_headers": coach_headers,
        "hitter": hitter,
        "hitter_headers": hitter_headers,
        "dave": dave,
        "maya": maya,
        "t1": t1,
        "t2": t2,
        "t3": t3,
    }


async def _view(api: httpx.AsyncClient, headers, thread_id: str) -> dict:
    seen = await api.get(f"/v1/threads/{thread_id}/messages", headers=headers)
    assert seen.status_code == 200, seen.text[:300]
    return seen.json()["thread"]


async def _send(api: httpx.AsyncClient, headers, thread_id: str, body: str) -> httpx.Response:
    return await api.post(f"/v1/threads/{thread_id}/messages", headers=headers, json={"body": body})


async def _provider_row(provider_id: str, user_id: str) -> list:
    return await _db.db.query("SELECT 1 FROM provider_blocks WHERE provider_id = $1 AND user_id = $2", [provider_id, user_id])


async def _user_row(blocker: str, blocked: str) -> list:
    return await _db.db.query("SELECT 1 FROM user_blocks WHERE blocker_user_id = $1 AND blocked_user_id = $2", [blocker, blocked])


@pytest.mark.parametrize(
    "thread,blocker,peer,row",
    [
        ("t1", "coach", "maya", "provider"),
        ("t2", "coach", "dave", "provider"),
        ("t2", "dave", "coach", "user"),
        ("t1", "maya", "coach", "user"),
        ("t3", "hitter", "maya", "provider"),
    ],
)
async def test_block_writes_the_row_flips_flags_and_unblock_clears(api: httpx.AsyncClient, thread: str, blocker: str, peer: str, row: str) -> None:
    w = await _world(api)
    tid = w[thread]
    by_headers = w[f"{blocker}_headers"] if f"{blocker}_headers" in w else await on_the_phone(w[blocker])
    other_headers = w[f"{peer}_headers"] if f"{peer}_headers" in w else await on_the_phone(w[peer])
    blocked = await api.put(f"/v1/threads/{tid}/block", headers=by_headers, json={})
    assert blocked.status_code == 204, blocked.text[:300]
    by_id = w[blocker]["providerId"] if row == "provider" and blocker in ("coach", "hitter") else w[blocker]["userId"]
    other_id = w[peer]["userId"]
    if row == "provider":
        pid = w[blocker]["providerId"]
        assert len(await _provider_row(pid, other_id)) == 1
    else:
        assert len(await _user_row(by_id, other_id)) == 1
    mine = await _view(api, by_headers, tid)
    assert mine["iBlocked"] is True
    assert mine["peer"]
    theirs = await _view(api, other_headers, tid)
    assert theirs["blocked"] is True
    assert refusal(await _send(api, other_headers, tid, "hello?"))[0] in (400, 403, 404, 409)
    cleared = await api.delete(f"/v1/threads/{tid}/block", headers=by_headers)
    assert cleared.status_code == 204, cleared.text[:300]
    if row == "provider":
        assert await _provider_row(w[blocker]["providerId"], other_id) == []
    else:
        assert await _user_row(by_id, other_id) == []
    assert (await _send(api, other_headers, tid, "back")).status_code == 201


async def test_blocked_side_cannot_send_but_can_block_back(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    maya_headers = await on_the_phone(w["maya"])
    assert (await api.put(f"/v1/threads/{w['t1']}/block", headers=maya_headers, json={})).status_code == 204
    assert (await _view(api, w["coach_headers"], w["t1"]))["blocked"] is True
    assert refusal(await _send(api, w["coach_headers"], w["t1"], "hi"))[0] in (400, 403, 404, 409)
    assert (await _view(api, w["coach_headers"], w["t1"]))["canBlock"] is True
    assert (await api.put(f"/v1/threads/{w['t1']}/block", headers=w["coach_headers"], json={})).status_code == 204
    assert len(await _provider_row(w["coach"]["providerId"], w["maya"]["userId"])) == 1
    assert len(await _user_row(w["maya"]["userId"], w["coach"]["userId"])) == 1


async def test_report_writes_only_the_report_row(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("VAMO_REPORT_V3", "0")
    w = await _world(api)
    dave_headers = await on_the_phone(w["dave"])
    reported = await api.post(f"/v1/threads/{w['t2']}/report", headers=dave_headers, json={"reason": "Pushy"})
    assert reported.status_code == 204, reported.text[:300]
    assert await _db.db.query("SELECT reporter_user_id, reported_user_id FROM message_reports") == [
        {"reporter_user_id": w["dave"]["userId"], "reported_user_id": w["coach"]["userId"]}
    ]
    assert await _db.db.query("SELECT 1 FROM user_blocks") == []
    assert await _db.db.query("SELECT 1 FROM provider_blocks") == []


async def test_report_leaves_block_working_independently(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("VAMO_REPORT_V3", "0")
    w = await _world(api)
    maya_headers = await on_the_phone(w["maya"])
    portal = await api.post("/v1/threads", headers=keyed(maya_headers), json={"providerId": w["coach"]["providerId"]})
    assert portal.status_code == 201, portal.text[:300]
    tid = portal.json()["threadId"]
    assert (await api.post(f"/v1/threads/{tid}/report", headers=maya_headers, json={"reason": "Spam"})).status_code == 204
    assert len(await _db.db.query("SELECT 1 FROM message_reports")) == 1
    assert await _db.db.query("SELECT 1 FROM user_blocks") == []
    assert (await _send(api, maya_headers, tid, "still can write")).status_code == 201
    assert (await api.put(f"/v1/threads/{tid}/block", headers=maya_headers, json={})).status_code == 204
    assert len(await _db.db.query("SELECT 1 FROM user_blocks")) == 1
    assert (await api.delete(f"/v1/threads/{tid}/block", headers=maya_headers)).status_code == 204
    assert await _db.db.query("SELECT 1 FROM user_blocks") == []
    assert len(await _db.db.query("SELECT 1 FROM message_reports")) == 1
