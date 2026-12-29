from __future__ import annotations

import re
from uuid import uuid4

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people


async def _gate_coach(api: httpx.AsyncClient) -> tuple[dict, dict, str]:
    teacher = await world.coach("Coach Alex")
    coach = await on_the_phone(teacher)
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(teacher, capacity=4, startTime="09:00", audience="all")
    session = {"id": await people.session_id(group["offering"]["id"])}
    return teacher, coach, session["id"]


async def _code(api: httpx.AsyncClient, coach: dict) -> str:
    page = await api.get("/v1/coach/invite-page", headers=coach)
    assert page.status_code == 200, page.text[:200]
    match = re.search(r"invite=([0-9a-f]+)", page.json()["inviteUrl"])
    assert match
    return match.group(1)


async def _thread(api: httpx.AsyncClient, coach: dict, player_id: str) -> str:
    start = await api.post("/v1/threads", headers=coach, json={"playerId": player_id})
    assert start.status_code in (200, 201), start.text[:200]
    return start.json()["threadId"]


async def test_invite_refuses_report_blocked_pair(api: httpx.AsyncClient) -> None:
    teacher, coach, session_id = await _gate_coach(api)
    dave = await world.player("Dave Kim")
    kid = await world.junior(dave, "Noah Kim", 2016)
    await _db.db.query("UPDATE players SET ntrp = 3.0 WHERE id = $1", [kid["id"]])
    await world.booked(dave, session_id, playerIds=[kid["id"]])
    thread_id = await _thread(api, coach, kid["id"])
    assert (await api.post(f"/v1/threads/{thread_id}/messages", headers=coach, json={"body": "See you Thursday"})).status_code in (200, 201)
    [msg] = await _db.db.query(
        "SELECT id FROM messages WHERE conversation_id = $1 AND sender_user_id = $2 ORDER BY created_at, id LIMIT 1", [thread_id, teacher["userId"]]
    )
    dave_headers = await on_the_phone(dave)
    reported = await api.post(f"/v1/threads/{thread_id}/report", headers=dave_headers, json={"reason": "spam", "evidenceMessageIds": [msg["id"]]})
    assert reported.status_code in (200, 201, 204), reported.text[:200]
    unblocked = await api.delete(f"/v1/threads/{thread_id}/block", headers=dave_headers)
    assert unblocked.status_code in (200, 201, 204), unblocked.text[:200]
    assert await _db.db.query("SELECT 1 FROM user_blocks") == []
    await _db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], dave["userId"]])
    denied = await api.post(f"/v1/coach/sessions/{session_id}/invites", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"playerId": kid["id"]})
    assert refusal(denied)[2] == "not_connected", denied.text[:200]
    assert await _db.db.query("SELECT 1 FROM bookings WHERE player_id = $1 AND status = 'invited'", [kid["id"]]) == []


async def test_pair_blocked_join_gets_no_lesson(api: httpx.AsyncClient) -> None:
    teacher, coach, session_id = await _gate_coach(api)
    bea = await world.player("Blocked Bea")
    await _db.db.query("UPDATE users SET phone = '+14155550177', phone_verified_at = now() WHERE id = $1", [bea["userId"]])
    bea_headers = await on_the_phone(bea)
    joined = await api.post("/v1/me/coaches", headers={**bea_headers, "Idempotency-Key": uuid4().hex}, json={"code": await _code(api, coach)})
    assert joined.status_code == 201, joined.text[:300]
    bea_player = {"id": await people.player_id(bea["userId"])}
    thread_id = await _thread(api, coach, bea_player["id"])
    assert (await api.post(f"/v1/threads/{thread_id}/messages", headers=coach, json={"body": "Hi Bea"})).status_code in (200, 201)
    [msg] = await _db.db.query(
        "SELECT id FROM messages WHERE conversation_id = $1 AND sender_user_id = $2 ORDER BY created_at, id LIMIT 1", [thread_id, teacher["userId"]]
    )
    assert (await api.post(f"/v1/threads/{thread_id}/report", headers=bea_headers, json={"reason": "spam", "evidenceMessageIds": [msg["id"]]})).status_code in (
        200,
        201,
        204,
    )
    blocked = await api.post(
        f"/v1/coach/sessions/{session_id}/phone-invites", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"phone": "+14155550177", "name": "Bea"}
    )
    assert refusal(blocked)[2] == "blocked_pair", blocked.text[:200]
    assert await _db.db.query("SELECT 1 FROM bookings WHERE booked_by_user_id = $1", [bea["userId"]]) == []
    pam = await world.player("Plain Pam")
    await _db.db.query("UPDATE users SET phone = '+14155550178', phone_verified_at = now() WHERE id = $1", [pam["userId"]])
    pam_headers = await on_the_phone(pam)
    assert (
        await api.post("/v1/me/coaches", headers={**pam_headers, "Idempotency-Key": uuid4().hex}, json={"code": await _code(api, coach)})
    ).status_code == 201
    assert (
        await api.post(
            f"/v1/coach/sessions/{session_id}/phone-invites", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"phone": "+14155550178", "name": "Pam"}
        )
    ).status_code == 201
    assert await _db.db.query("SELECT 1 FROM bookings WHERE booked_by_user_id = $1", [pam["userId"]]) != []


async def test_pair_blocked_join_gets_no_event(api: httpx.AsyncClient) -> None:
    coach = await people.card_coach(api, name="Coach Alex")
    teacher = await people.teacher("Coach Alex")
    made = await world.camp(
        teacher,
        title="Junior Camp",
        audience="juniors",
        methods=["venmo"],
        capacity=4,
        schedule={"startDate": world.in_days(14), "endDate": world.in_days(16), "startTime": "09:00", "endTime": "12:00"},
        refund={"fullRefundDaysBefore": 7, "lateRefundPct": 50},
        options=[{"label": "Mon-Wed", "priceCents": 27000}],
    )
    event_id = made["event"]["id"]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1", [event_id])
    await api.post(
        f"/v1/host/events/{event_id}/options/{option['id']}/phone-invites",
        headers={**coach, "Idempotency-Key": uuid4().hex},
        json={"phone": "+14155550179", "name": "Eddie"},
    )
    parent = await world.player("Eve Parent")
    await _db.db.query("UPDATE users SET phone = '+14155550179', phone_verified_at = now() WHERE id = $1", [parent["userId"]])
    await _db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [parent["userId"], teacher["userId"]])
    parent_headers = await on_the_phone(parent)
    joined = await api.post("/v1/me/coaches", headers={**parent_headers, "Idempotency-Key": uuid4().hex}, json={"code": await _code(api, coach)})
    assert refusal(joined)[2] == "blocked_pair", joined.text[:200]
    assert await _db.db.query("SELECT 1 FROM event_registrations WHERE booked_by_user_id = $1", [parent["userId"]]) == []


async def test_join_refusal_identical_across_block_kinds(api: httpx.AsyncClient) -> None:
    teacher, coach, _session = await _gate_coach(api)
    code = await _code(api, coach)
    ava = await world.player("Ava Blocked")
    await _db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], ava["userId"]])
    first = await api.post("/v1/me/coaches", headers={**(await on_the_phone(ava)), "Idempotency-Key": uuid4().hex}, json={"code": code})
    assert "blocked_pair" in first.text
    ben = await world.player("Ben Blocked")
    await _db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [ben["userId"], teacher["userId"]])
    second = await api.post("/v1/me/coaches", headers={**(await on_the_phone(ben)), "Idempotency-Key": uuid4().hex}, json={"code": code})
    assert second.text == first.text
    assert "Alex Rivera" not in first.text and "taking bookings" not in first.text and "report" not in first.text.lower()


async def test_thread_cant_send_identical_across_block_kinds(api: httpx.AsyncClient) -> None:
    teacher, coach, session_id = await _gate_coach(api)
    maya = await world.player("Maya Chen")
    await world.booked(maya, session_id)
    thread_id = await _thread(api, coach, (await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [maya["userId"]]))[0]["id"])
    maya_headers = await on_the_phone(maya)

    async def cant() -> str:
        read = await api.get(f"/v1/threads/{thread_id}/messages", headers=maya_headers)
        assert read.status_code == 200, read.text[:200]
        return read.json()["thread"]["cantSend"]

    await _db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], maya["userId"]])
    provider_says = await cant()
    await _db.db.query("DELETE FROM provider_blocks")
    await _db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [teacher["userId"], maya["userId"]])
    assert await cant() == provider_says == "You can’t write to Coach. Booked lessons stay on the calendar."


async def _draft_camp(api: httpx.AsyncClient, coach: dict) -> tuple[str, str]:
    made = await api.post(
        "/v1/host/events",
        headers={**coach, "Idempotency-Key": uuid4().hex},
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Junior Camp",
            "capacity": 4,
            "audience": "juniors",
            "schedule": {"startDate": world.in_days(14), "endDate": world.in_days(16), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["venmo"],
            "options": [{"label": "Mon-Wed", "priceCents": 27000}],
        },
    )
    assert made.status_code in (200, 201), made.text[:300]
    event_id = made.json()["event"]["id"]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1", [event_id])
    return event_id, option["id"]


async def test_draft_join_then_publish_attaches_one(api: httpx.AsyncClient) -> None:
    coach = await people.card_coach(api, name="Coach Alex")
    _teacher = await people.teacher("Coach Alex")
    event_id, option_id = await _draft_camp(api, coach)
    await api.post(
        f"/v1/host/events/{event_id}/options/{option_id}/phone-invites",
        headers={**coach, "Idempotency-Key": uuid4().hex},
        json={"phone": "+14155550180", "name": "Jo"},
    )
    parent = await world.player("Casey Parent")
    await _db.db.query("UPDATE users SET phone = '+14155550180', phone_verified_at = now() WHERE id = $1", [parent["userId"]])
    kid = await world.junior(parent, "Jo Kim", 2016)
    joined = await api.post("/v1/me/coaches", headers={**(await on_the_phone(parent)), "Idempotency-Key": uuid4().hex}, json={"code": await _code(api, coach)})
    assert joined.json()["invitedEvents"] == 0
    assert await _db.db.query("SELECT 1 FROM event_registrations WHERE player_id = $1", [kid["id"]]) == []
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers={**coach, "Idempotency-Key": uuid4().hex}, json={})
    assert published.status_code == 200, published.text[:200]
    [reg] = await _db.db.query("SELECT status FROM event_registrations WHERE player_id = $1", [kid["id"]])
    assert reg["status"] == "invited"
    again = await api.post(f"/v1/host/events/{event_id}/publish", headers={**coach, "Idempotency-Key": uuid4().hex}, json={})
    assert again.status_code == 200, again.text[:200]
    assert (await _db.db.query("SELECT status FROM event_registrations WHERE player_id = $1", [kid["id"]])) == [reg]


async def test_blocked_at_publish_delivers_nothing(api: httpx.AsyncClient) -> None:
    coach = await people.card_coach(api, name="Coach Alex")
    teacher = await people.teacher("Coach Alex")
    event_id, option_id = await _draft_camp(api, coach)
    await api.post(
        f"/v1/host/events/{event_id}/options/{option_id}/phone-invites",
        headers={**coach, "Idempotency-Key": uuid4().hex},
        json={"phone": "+14155550181", "name": "Jo"},
    )
    parent = await world.player("Casey Parent")
    await _db.db.query("UPDATE users SET phone = '+14155550181', phone_verified_at = now() WHERE id = $1", [parent["userId"]])
    kid = await world.junior(parent, "Jo Kim", 2016)
    parent_headers = await on_the_phone(parent)
    assert (
        await api.post(
            "/v1/me/coaches", headers={**parent_headers, "Idempotency-Key": uuid4().hex}, json={"code": await _code(api, coach), "playerId": kid["id"]}
        )
    ).status_code in (200, 201)
    thread_id = await _thread(api, coach, kid["id"])
    assert (await api.post(f"/v1/threads/{thread_id}/messages", headers=coach, json={"body": "Hi Jo"})).status_code in (200, 201)
    [msg] = await _db.db.query(
        "SELECT id FROM messages WHERE conversation_id = $1 AND sender_user_id = $2 ORDER BY created_at, id LIMIT 1", [thread_id, teacher["userId"]]
    )
    assert (
        await api.post(f"/v1/threads/{thread_id}/report", headers=parent_headers, json={"reason": "spam", "evidenceMessageIds": [msg["id"]]})
    ).status_code in (200, 201, 204)
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers={**coach, "Idempotency-Key": uuid4().hex}, json={})).status_code == 200
    assert await _db.db.query("SELECT 1 FROM event_registrations WHERE player_id = $1", [kid["id"]]) == []


async def test_join_with_code_only_joins(api: httpx.AsyncClient) -> None:
    _teacher, coach, _session = await _gate_coach(api)
    dave = await world.player("Dave Kim")
    joined = await api.post("/v1/me/coaches", headers={**(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex}, json={"code": await _code(api, coach)})
    assert joined.status_code == 201, joined.text[:200]
    assert joined.json()["providerName"] == "Coach Alex"


async def test_create_without_request_id_books(api: httpx.AsyncClient) -> None:
    teacher, _coach, session_id = await _gate_coach(api)
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    dave = await world.player("Dave Kim")
    kid = await world.junior(dave, "Noah Kim", 2016)
    await _db.db.query("UPDATE players SET ntrp = 3.0 WHERE id = $1", [kid["id"]])
    made = await api.post(
        "/v1/bookings", headers={**(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex}, json={"sessionId": session_id, "playerIds": [kid["id"]]}
    )
    assert made.status_code == 201, made.text[:300]
    assert (await _db.db.query("SELECT status FROM bookings WHERE player_id = $1", [kid["id"]])) != []


async def test_whole_order_claim_remind_keeps_members(api: httpx.AsyncClient) -> None:
    coach = await people.card_coach(api)
    teacher = await people.teacher("Alex Rivera")
    handle = await api.patch("/v1/coach/pay-methods", headers=coach, json={"venmoHandle": "alex-tennis", "zelleContact": "alex@example.com", "takesCash": True})
    assert handle.status_code == 200, handle.text[:200]
    group = await world.lesson(
        teacher, kind="group", title="Private lesson", capacity=4, priceCents=4000, methods=["venmo", "zelle", "cash"], audience="juniors"
    )
    session = {"id": await people.session_id(group["offering"]["id"])}
    dave = await world.player("Dave Kim")
    noah = await world.junior(dave, "Noah Kim", 2016)
    leo = await world.junior(dave, "Leo Kim", 2016)
    await _db.db.query("UPDATE players SET ntrp = 3.0 WHERE id = ANY($1)", [[noah["id"], leo["id"]]])
    made = await people.book(api, dave, session["id"], playerIds=[noah["id"], leo["id"]], method="venmo")
    order_id = made["order"]["id"]
    assert (
        await api.post(f"/v1/orders/{order_id}/mark-sent", headers={**(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    ).status_code == 200
    cards = (await api.get("/v1/coach/todo", headers=coach)).json()
    assert cards["title"] == "To do · 1"
    [row] = cards["rows"]
    assert row["kind"] == "claim"
    assert row["text"] in [f"Dave Kim says they sent $80 by Venmo for {child}’s Private lesson" for child in ("Noah", "Leo")]
    assert (row["actionLabel"], row["href"]) == ("Check", "/money")
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session["id"]])
    [row] = (await api.get("/v1/coach/todo", headers=coach)).json()["rows"]
    assert row["kind"] == "claim"
    assert (row["actionLabel"], row["href"]) == ("Check", "/money")
    assert (await api.post("/v1/coach/money/reminders", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"orderId": order_id})).status_code == 200
    rows = await _db.db.query("SELECT sent_at, not_received_at FROM bookings WHERE order_id = $1", [order_id])
    assert all(r["sent_at"] is not None and r["not_received_at"] is None for r in rows)
    [note] = await _db.db.query("SELECT body FROM notifications WHERE user_id = $1 AND kind = 'payment.reminder'", [dave["userId"]])
    assert "Please check your payment to Alex Rivera." in note["body"]
    assert len((await api.get("/v1/coach/todo", headers=coach)).json()["rows"]) == 1
