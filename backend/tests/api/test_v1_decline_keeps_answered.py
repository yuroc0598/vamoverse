from __future__ import annotations

from uuid import uuid4

import httpx

from app.core import db
from app.domains.bookings.service.allocation_holds import expire_holds
from tests import world
from tests.api.people import on_the_phone, refusal


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _coach() -> dict:
    teacher = await world.coach("Alex Answer")
    await db.db.query(
        "UPDATE providers SET private_minutes = 60, rate_private_cents = 9000, safety_status = 'verified', venmo_handle = 'alex-answer' WHERE id = $1",
        [teacher["providerId"]],
    )
    return teacher


async def _asked(api: httpx.AsyncClient, teacher: dict, payer: dict) -> dict:
    asked = await api.post(
        "/v1/lesson-requests",
        headers=_new(await on_the_phone(payer)),
        json={"coachProviderId": teacher["providerId"], "playerId": payer["playerId"], "kind": "private"},
    )
    assert asked.status_code == 201, asked.text[:300]
    return asked.json()


async def _offer(api: httpx.AsyncClient, teacher: dict, payer: dict, request_id: str | None, day: str, start: str = "19:00") -> dict:
    feeder = await world.lesson(teacher, kind="group", capacity=40, startDate=world.in_days(9))
    [frow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [feeder["offering"]["id"]])
    await world.booked(payer, frow["id"], method="venmo")
    player_id = payer["playerId"]
    body: dict = {
        "kind": "private",
        "title": "Private lesson",
        "capacity": 1,
        "priceCents": 9000,
        "methods": ["venmo"],
        "startDate": day,
        "startTime": start,
        "durationMinutes": 60,
        "forPlayerId": player_id,
    }
    if request_id is not None:
        body["lessonRequestId"] = request_id
    made = await api.post("/v1/coach/offerings", headers=_new(await on_the_phone(teacher)), json=body)
    assert made.status_code == 201, made.text[:300]
    return made.json()


async def _cards(api: httpx.AsyncClient, teacher: dict, payer: dict, request_id: str) -> tuple[dict, dict]:
    mine = await api.get(f"/v1/lesson-requests/{request_id}", headers=await on_the_phone(payer))
    assert mine.status_code == 200, mine.text[:200]
    theirs = await api.get(f"/v1/coach/lesson-requests/{request_id}", headers=await on_the_phone(teacher))
    assert theirs.status_code == 200, theirs.text[:200]
    return mine.json(), theirs.json()


async def _todo_kinds(api: httpx.AsyncClient, person: dict) -> list[str]:
    seen = await api.get("/v1/todo", headers=await on_the_phone(person))
    assert seen.status_code == 200, seen.text[:200]
    return [c["kind"] for c in seen.json()["cards"]]


async def test_pick_time_decline_keeps_request_answered(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    payer = await world.player("Maya Kept")
    card = await _asked(api, teacher, payer)
    made = await _offer(api, teacher, payer, card["requestId"], world.in_days(3))
    [invite] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND status = 'invited'", [made["sessionId"]])
    declined = await api.post(f"/v1/bookings/{invite['id']}/decline-invite", headers=_new(await on_the_phone(payer)), json={})
    assert declined.status_code == 200, declined.text[:300]
    mine, theirs = await _cards(api, teacher, payer, card["requestId"])
    assert mine["state"] == "invited" and mine["invite"] is not None
    assert theirs["state"] == "invited" and theirs["invite"] is not None
    assert "request" not in await _todo_kinds(api, teacher)
    again = await api.post(
        "/v1/lesson-requests",
        headers=_new(await on_the_phone(payer)),
        json={"coachProviderId": teacher["providerId"], "playerId": payer["playerId"], "kind": "private"},
    )
    assert again.status_code == 201, again.text[:300]


async def test_normal_form_decline_keeps_request_answered(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    payer = await world.player("Maya Normal")
    card = await _asked(api, teacher, payer)
    made = await _offer(api, teacher, payer, None, world.in_days(3))
    [invite] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND status = 'invited'", [made["sessionId"]])
    declined = await api.post(f"/v1/bookings/{invite['id']}/decline-invite", headers=_new(await on_the_phone(payer)), json={})
    assert declined.status_code == 200, declined.text[:300]
    mine, theirs = await _cards(api, teacher, payer, card["requestId"])
    assert mine["state"] == "invited" and mine["invite"] is not None
    assert theirs["state"] == "invited" and theirs["invite"] is not None
    assert "request" not in await _todo_kinds(api, teacher)
    assert "request" not in await _todo_kinds(api, payer)
    again = await api.post(
        "/v1/lesson-requests",
        headers=_new(await on_the_phone(payer)),
        json={"coachProviderId": teacher["providerId"], "playerId": payer["playerId"], "kind": "private"},
    )
    assert again.status_code == 201, again.text[:300]


async def test_expired_invite_keeps_request_answered(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    payer = await world.player("Maya Expired")
    card = await _asked(api, teacher, payer)
    made = await _offer(api, teacher, payer, None, world.in_days(3))
    [invite] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND status = 'invited'", [made["sessionId"]])
    await db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '1 hour' WHERE id = $1", [invite["id"]])
    assert await expire_holds(db.db) >= 1
    mine, _ = await _cards(api, teacher, payer, card["requestId"])
    assert mine["state"] == "invited" and mine["invite"] is not None
    again = await api.post(
        "/v1/lesson-requests",
        headers=_new(await on_the_phone(payer)),
        json={"coachProviderId": teacher["providerId"], "playerId": payer["playerId"], "kind": "private"},
    )
    assert again.status_code == 201, again.text[:300]


async def test_coach_take_back_keeps_request_answered(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    payer = await world.player("Maya Withdrawn")
    card = await _asked(api, teacher, payer)
    made = await _offer(api, teacher, payer, None, world.in_days(3))
    [invite] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND status = 'invited'", [made["sessionId"]])
    took = await api.post(f"/v1/bookings/{invite['id']}/cancel", headers=_new(await on_the_phone(teacher)), json={})
    assert took.status_code == 200, took.text[:300]
    mine, theirs = await _cards(api, teacher, payer, card["requestId"])
    assert mine["state"] == "invited" and mine["invite"] is not None
    assert theirs["state"] == "invited" and theirs["invite"] is not None
    again = await api.post(
        "/v1/lesson-requests",
        headers=_new(await on_the_phone(payer)),
        json={"coachProviderId": teacher["providerId"], "playerId": payer["playerId"], "kind": "private"},
    )
    assert again.status_code == 201, again.text[:300]


async def test_take_back_then_new_request(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    payer = await world.player("Maya Back")
    card = await _asked(api, teacher, payer)
    back = await api.post(
        f"/v1/lesson-requests/{card['requestId']}/take-back",
        headers=_new(await on_the_phone(payer)),
        json={"version": card["version"]},
    )
    assert back.status_code == 200, back.text[:300]
    assert back.json()["state"] == "withdrawn"
    again = await api.post(
        "/v1/lesson-requests",
        headers=_new(await on_the_phone(payer)),
        json={"coachProviderId": teacher["providerId"], "playerId": payer["playerId"], "kind": "private"},
    )
    assert again.status_code == 201, again.text[:300]


async def test_coach_decline_stays_declined(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    payer = await world.player("Maya Refused")
    card = await _asked(api, teacher, payer)
    from app.domains.bookings.service import lesson_requests as lesson_svc

    declined = await lesson_svc.decline_request(db.db, card["requestId"], card["version"])
    assert declined["state"] == "declined"
    mine, _ = await _cards(api, teacher, payer, card["requestId"])
    assert mine["state"] == "declined"
    assert mine["endReason"] == "coach_declined"


async def test_midnight_refused_once_and_weekly(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    payer = await world.player("Maya Midnight")
    feeder = await world.lesson(teacher, kind="group", capacity=40, startDate=world.in_days(9))
    [frow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [feeder["offering"]["id"]])
    await world.booked(payer, frow["id"], method="venmo")
    coach = _new(await on_the_phone(teacher))
    once = await api.post(
        "/v1/coach/offerings",
        headers=coach,
        json={
            "kind": "private",
            "title": "Late lesson",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["venmo"],
            "startDate": world.in_days(3),
            "startTime": "23:45",
            "durationMinutes": 60,
            "forPlayerId": payer["playerId"],
        },
    )
    assert refusal(once) == (422, "invalid_input", "ends_after_midnight")
    assert "after midnight" in once.json()["error"]["message"]
    weekly = await api.post(
        "/v1/coach/offerings",
        headers=_new(await on_the_phone(teacher)),
        json={
            "kind": "group",
            "title": "Late clinic",
            "capacity": 8,
            "priceCents": 4000,
            "methods": ["venmo"],
            "startDate": world.in_days(3),
            "startTime": "23:45",
            "durationMinutes": 60,
            "repeatWeekdays": [world.weekday_in(3)],
            "holidays": "keep",
        },
    )
    assert refusal(weekly) == (422, "invalid_input", "ends_after_midnight")


async def test_clash_names_clinic(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    payer = await world.player("Maya Clash")
    busy = await world.lesson(teacher, kind="group", capacity=8, title="3.5 Doubles Clinic", startDate=world.in_days(3), startTime="18:00", durationMinutes=90)
    assert busy["offering"]["id"]
    [crow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [busy["offering"]["id"]])
    await world.booked(payer, crow["id"], method="venmo")
    feeder = await world.lesson(teacher, kind="group", capacity=40, startDate=world.in_days(9))
    [frow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [feeder["offering"]["id"]])
    await world.booked(payer, frow["id"], method="venmo")
    clash = await api.post(
        "/v1/coach/offerings",
        headers=_new(await on_the_phone(teacher)),
        json={
            "kind": "private",
            "title": "Private lesson",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["venmo"],
            "startDate": world.in_days(3),
            "startTime": "18:30",
            "durationMinutes": 60,
            "forPlayerId": payer["playerId"],
        },
    )
    assert refusal(clash)[2] == "clash"
    assert clash.json()["error"]["message"] == "3.5 Doubles Clinic, 6–7:30 PM, is at the same time."
