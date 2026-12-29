import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people
from tests.stories.conftest import keyed


async def _reported(api: httpx.AsyncClient) -> dict:
    teacher, parent = await people.connected_coach_and_player()
    await people.make_client(api, teacher, parent, startDate=world.in_days(6))
    opened = await api.post("/v1/threads", headers=keyed(await on_the_phone(parent)), json={"userId": teacher["userId"]})
    assert opened.status_code in (200, 201), opened.text[:300]
    thread_id = opened.json()["threadId"]
    sent = await api.post(f"/v1/threads/{thread_id}/messages", headers=keyed(await on_the_phone(teacher)), json={"body": "hey"})
    assert sent.status_code in (200, 201), sent.text[:300]
    reported = await api.post(
        f"/v1/threads/{thread_id}/report",
        headers=keyed(await on_the_phone(parent)),
        json={"reason": "spam", "evidenceMessageIds": [sent.json()["id"]]},
    )
    assert reported.status_code == 204, reported.text[:300]
    return {"teacher": teacher, "parent": parent, "thread_id": thread_id}


async def _private_session(api: httpx.AsyncClient, teacher) -> str:
    lesson = await world.lesson(
        teacher, kind="private", capacity=1, priceCents=9000, methods=["cash"], audience="adults", startDate=world.in_days(14), startTime="19:00"
    )
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [lesson["offering"]["id"]])
    return session["id"]


async def test_invite_refuses_a_reported_pair(api: httpx.AsyncClient) -> None:
    found = await _reported(api)
    session_id = await _private_session(api, found["teacher"])
    shut = await api.post(
        f"/v1/coach/sessions/{session_id}/invites",
        headers=keyed(await on_the_phone(found["teacher"])),
        json={"playerId": await people.player_id(found["parent"]["userId"])},
    )
    assert refusal(shut)[0:3:2] == (403, "not_connected"), shut.text[:300]


async def test_invite_refuses_a_plain_block_neutrally(api: httpx.AsyncClient) -> None:
    teacher, parent = await people.connected_coach_and_player()
    await people.make_client(api, teacher, parent, startDate=world.in_days(6))
    await _db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [parent["userId"], teacher["userId"]])
    session_id = await _private_session(api, teacher)
    shut = await api.post(
        f"/v1/coach/sessions/{session_id}/invites",
        headers=keyed(await on_the_phone(teacher)),
        json={"playerId": await people.player_id(parent["userId"])},
    )
    assert shut.status_code == 403, shut.text[:300]
    assert shut.json()["error"]["message"] == "This isn’t available right now."
    assert refusal(shut) == (403, "forbidden", "blocked_pair"), shut.text[:300]
