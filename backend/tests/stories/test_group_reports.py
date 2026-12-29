import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone, refusal


async def _direct_pair(api: httpx.AsyncClient) -> dict:
    coach = await world.coach("Coach Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    parent = await world.player("Dave Kim")
    kid = await world.junior(parent, "Noah Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    offering = await world.lesson(coach, capacity=4, startTime="09:00", audience="all")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering["offering"]["id"]])
    await world.booked(parent, session["id"], playerIds=[kid["id"]])
    started = await api.post("/v1/threads", headers=await on_the_phone(coach), json={"playerId": kid["id"]})
    assert started.status_code in (200, 201), started.text[:200]
    thread_id = started.json()["threadId"]
    assert (await api.post(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(coach), json={"body": "See you Thursday"})).status_code in (200, 201)
    assert (await api.post(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(parent), json={"body": "Got it"})).status_code in (200, 201)
    return {"coach": coach, "parent": parent, "kid": kid, "thread_id": thread_id, "session_id": session["id"]}


async def _coach_msg(thread_id: str, coach_id: str) -> str:
    [row] = await db.db.query(
        "SELECT id FROM messages WHERE conversation_id = $1 AND sender_user_id = $2 ORDER BY created_at, id LIMIT 1", [thread_id, coach_id]
    )
    return row["id"]


async def _view(api: httpx.AsyncClient, viewer: dict, thread_id: str) -> dict:
    seen = await api.get(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(viewer))
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()["thread"]


async def test_person_report_validation(api: httpx.AsyncClient) -> None:
    pair = await _direct_pair(api)
    ev = await _coach_msg(pair["thread_id"], pair["coach"]["userId"])
    parent = await on_the_phone(pair["parent"])
    assert refusal(await api.post(f"/v1/threads/{pair['thread_id']}/report", headers=parent, json={"evidenceMessageIds": [ev]})) == (
        400,
        "bad_request",
        "reason_required",
    )
    assert refusal(await api.post(f"/v1/threads/{pair['thread_id']}/report", headers=parent, json={"reason": "Pushy", "evidenceMessageIds": [ev]})) == (
        400,
        "bad_request",
        "reason_required",
    )
    assert refusal(
        await api.post(
            f"/v1/threads/{pair['thread_id']}/report",
            headers=parent,
            json={"reason": "spam", "evidenceMessageIds": [f"msg_nope{i}" for i in range(21)]},
        )
    ) == (400, "bad_request", "evidence_too_many")
    assert refusal(
        await api.post(f"/v1/threads/{pair['thread_id']}/report", headers=parent, json={"reason": "spam", "evidenceMessageIds": ["msg_doesnotexist"]})
    ) == (400, "bad_request", "evidence_foreign")
    [mine] = await db.db.query(
        "SELECT id FROM messages WHERE conversation_id = $1 AND sender_user_id = $2 ORDER BY created_at, id LIMIT 1",
        [pair["thread_id"], pair["parent"]["userId"]],
    )
    assert refusal(await api.post(f"/v1/threads/{pair['thread_id']}/report", headers=parent, json={"reason": "spam", "evidenceMessageIds": [mine["id"]]})) == (
        400,
        "bad_request",
        "evidence_reported_missing",
    )


async def test_person_report_writes_pending_evidence_and_blocks_both_ways(api: httpx.AsyncClient) -> None:
    pair = await _direct_pair(api)
    ev = await _coach_msg(pair["thread_id"], pair["coach"]["userId"])
    parent, coach = await on_the_phone(pair["parent"]), await on_the_phone(pair["coach"])
    reported = await api.post(f"/v1/threads/{pair['thread_id']}/report", headers=parent, json={"reason": "spam", "evidenceMessageIds": [ev, ev]})
    assert reported.status_code == 204, reported.text[:200]
    assert await db.db.query("SELECT status, reason FROM message_reports") == [{"status": "pending", "reason": "spam"}]
    assert await db.db.query("SELECT message_id FROM message_report_evidence") == [{"message_id": ev}]
    assert await db.db.query("SELECT blocker_user_id, blocked_user_id FROM user_blocks") == [
        {"blocker_user_id": pair["parent"]["userId"], "blocked_user_id": pair["coach"]["userId"]}
    ]
    assert (await api.post(f"/v1/threads/{pair['thread_id']}/messages", headers=parent, json={"body": "x"})).status_code == 403
    assert (await api.post(f"/v1/threads/{pair['thread_id']}/messages", headers=coach, json={"body": "x"})).status_code == 403


async def test_person_report_blocks_booking_and_unblock_keeps_report(api: httpx.AsyncClient) -> None:
    pair = await _direct_pair(api)
    ev = await _coach_msg(pair["thread_id"], pair["coach"]["userId"])
    parent = await on_the_phone(pair["parent"])
    assert (await api.post(f"/v1/threads/{pair['thread_id']}/report", headers=parent, json={"reason": "spam", "evidenceMessageIds": [ev]})).status_code == 204
    fresh = await world.lesson(pair["coach"], capacity=4, startTime="10:00", audience="all")
    [second] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [fresh["offering"]["id"]])
    try:
        await world.booked(pair["parent"], second["id"], playerIds=[pair["kid"]["id"]])
        booked = True
    except Exception as caught:
        booked = getattr(caught, "reason", None)
    assert booked == "blocked_pair"
    unblocked = await api.request("DELETE", f"/v1/threads/{pair['thread_id']}/block", headers=parent)
    assert unblocked.status_code == 204, unblocked.text[:200]
    assert await db.db.query("SELECT 1 FROM user_blocks") == []
    assert await db.db.query("SELECT status FROM message_reports") == [{"status": "pending"}]
    assert (await api.post(f"/v1/threads/{pair['thread_id']}/messages", headers=parent, json={"body": "back"})).status_code == 201


async def test_person_report_repeated_merges_evidence(api: httpx.AsyncClient) -> None:
    pair = await _direct_pair(api)
    parent = await on_the_phone(pair["parent"])
    coach_ids = [
        row["id"]
        for row in await db.db.query(
            "SELECT id FROM messages WHERE conversation_id = $1 AND sender_user_id = $2 ORDER BY created_at, id",
            [pair["thread_id"], pair["coach"]["userId"]],
        )
    ]
    once = await api.post(f"/v1/threads/{pair['thread_id']}/report", headers=parent, json={"reason": "spam", "evidenceMessageIds": [coach_ids[0]]})
    assert once.status_code == 204
    twice = await api.post(f"/v1/threads/{pair['thread_id']}/report", headers=parent, json={"reason": "spam", "evidenceMessageIds": coach_ids})
    assert twice.status_code == 204
    assert await db.db.query("SELECT id FROM message_reports") != []
    assert len(await db.db.query("SELECT message_id FROM message_report_evidence")) == len(coach_ids)


async def test_report_sides_stay_secret(api: httpx.AsyncClient) -> None:
    pair = await _direct_pair(api)
    ev = await _coach_msg(pair["thread_id"], pair["coach"]["userId"])
    parent = await on_the_phone(pair["parent"])
    assert (await api.post(f"/v1/threads/{pair['thread_id']}/report", headers=parent, json={"reason": "spam", "evidenceMessageIds": [ev]})).status_code == 204
    reported_view = await _view(api, pair["coach"], pair["thread_id"])
    assert "pairBlocked" not in reported_view
    assert "evidence" not in str(reported_view) and "reported_user" not in str(reported_view) and "message_reports" not in str(reported_view)
    reporter_view = await _view(api, pair["parent"], pair["thread_id"])
    assert reporter_view["pairBlocked"] is True
    listed = await api.get("/v1/threads", headers=await on_the_phone(pair["coach"]))
    assert "pairBlocked" not in str(listed.json()) and "message_reports" not in str(listed.json())
    found = await api.post("/v1/threads/search", headers=await on_the_phone(pair["coach"]), json={"q": "Noah"})
    assert found.status_code == 200, found.text[:200]
    assert "pairBlocked" not in str(found.json())
    notes = await db.db.query("SELECT kind, title, body FROM notifications WHERE user_id = $1", [pair["coach"]["userId"]])
    assert "report" not in str(notes).lower()
    assert await db.db.query("SELECT status FROM message_reports") == [{"status": "pending"}]
    assert await db.db.query("SELECT count(*)::int AS n FROM message_report_evidence") == [{"n": 1}]


async def test_blocked_coach_sees_first_name_and_history_only(api: httpx.AsyncClient) -> None:
    pair = await _direct_pair(api)
    coach_headers = await on_the_phone(pair["coach"])
    full = await api.get(f"/v1/coach/players/{pair['kid']['id']}", headers=coach_headers)
    assert full.status_code == 200, full.text[:200]
    assert full.json()["playerName"] == "Noah Kim"
    await db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [pair["coach"]["providerId"], pair["parent"]["userId"]])
    redacted = await api.get(f"/v1/coach/players/{pair['kid']['id']}", headers=coach_headers)
    assert redacted.status_code == 200, redacted.text[:200]
    body = redacted.json()
    assert body["playerName"] == "Noah"
    assert body["age"] is None and body["photoUrl"] is None and body["family"] == [] and body["comingUp"]["rows"] == []
    assert body["history"]["rows"] == full.json()["history"]["rows"]
