from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _verified_coach():
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    return teacher


async def _session_id(offering_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    return row["id"]


async def _self_player_id(user_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [user_id])
    return row["id"]


async def _connect(api: httpx.AsyncClient, teacher, parent: dict, player_id: str) -> None:
    feeder = await world.lesson(teacher, kind="group", capacity=40, audience="all", startDate=world.in_days(9))
    phone = await on_the_phone(parent)
    body: dict = {"sessionId": await _session_id(feeder["offering"]["id"])}
    if player_id != await _self_player_id(parent["userId"]):
        body["playerIds"] = [player_id]
    first = await api.post("/v1/bookings", headers=_new(phone), json=body)
    assert first.status_code == 201, first.text[:300]


async def _camp_invite(api: httpx.AsyncClient, teacher, parent: dict, player_id: str) -> str:
    from app.domains.events.schemas import NewEvent
    from app.domains.events.service.host_events import create_event, publish_event

    data = {
        "kind": "camp",
        "locationName": "Central Park Courts",
        "title": "Junior Camp",
        "audience": "all",
        "capacity": 20,
        "schedule": {"startDate": world.in_days(4), "endDate": world.in_days(6), "startTime": "09:00", "endTime": "12:00"},
        "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        "methods": ["cash"],
        "options": [{"label": "Whole camp", "priceCents": 5000}],
    }
    made = await create_event(db.db, teacher["providerId"], teacher, NewEvent.model_validate(data))
    await publish_event(db.db, teacher, made["event"]["id"])
    sent = await api.post(
        f"/v1/host/events/{made['event']['id']}/options/{made['options'][0]['id']}/invites",
        headers=_new(await on_the_phone(teacher)),
        json={"playerId": player_id},
    )
    assert sent.status_code == 201, sent.text[:300]
    return sent.json()["registrationId"]


async def _rename(api: httpx.AsyncClient, parent: dict, player_id: str, name: str) -> None:
    phone = await on_the_phone(parent)
    renamed = await api.patch(f"/v1/players/{player_id}", headers=_new(phone), json={"displayName": name})
    assert renamed.status_code == 200, renamed.text[:300]


async def test_rename_rewrites_open_invites(api: httpx.AsyncClient, database: db.Db) -> None:
    from app.domains.bookings.service.invite_facts import load_invite_facts

    teacher = await _verified_coach()
    parent = await world.player("Dave Kim")
    leo = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'beginner' WHERE id = $1", [leo["id"]])
    await _connect(api, teacher, parent, leo["id"])
    lesson = await world.lesson(teacher, kind="group", capacity=6, audience="all")
    sent = await api.post(
        f"/v1/coach/sessions/{await _session_id(lesson['offering']['id'])}/invites",
        headers=_new(await on_the_phone(teacher)),
        json={"playerId": leo["id"]},
    )
    assert sent.status_code == 201, sent.text[:300]
    registration_id = await _camp_invite(api, teacher, parent, leo["id"])
    await _rename(api, parent, leo["id"], "Owen Kim")
    cards = await load_invite_facts(db.db, parent["userId"], [sent.json()["bookingId"], registration_id])
    assert cards[sent.json()["bookingId"]]["forPlayer"] == {"playerId": leo["id"], "name": "Owen Kim"}
    assert cards[registration_id]["forPlayer"] == {"playerId": leo["id"], "name": "Owen Kim"}


async def test_rename_keeps_old_name_where_blocked(api: httpx.AsyncClient, database: db.Db) -> None:
    from app.core.db import tx
    from app.domains.bookings.service.invite_facts import load_invite_facts
    from app.domains.students.service.blocks import block_user

    teacher = await _verified_coach()
    parent = await world.player("Dave Kim")
    leo = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'beginner' WHERE id = $1", [leo["id"]])
    await _connect(api, teacher, parent, leo["id"])
    lesson = await world.lesson(teacher, kind="group", capacity=6, audience="all")
    sent = await api.post(
        f"/v1/coach/sessions/{await _session_id(lesson['offering']['id'])}/invites",
        headers=_new(await on_the_phone(teacher)),
        json={"playerId": leo["id"]},
    )
    assert sent.status_code == 201, sent.text[:300]
    booking_id = sent.json()["bookingId"]
    registration_id = await _camp_invite(api, teacher, parent, leo["id"])
    async with tx() as t:
        await block_user(t, parent["userId"], teacher["userId"])
    await _rename(api, parent, leo["id"], "Owen Kim")
    cards = await load_invite_facts(db.db, teacher["userId"], [booking_id, registration_id])
    assert cards[booking_id]["forPlayer"] == {"playerId": leo["id"], "name": "Leo Kim"}
    assert cards[registration_id]["forPlayer"] == {"playerId": leo["id"], "name": "Leo Kim"}


async def test_rename_rewrites_cancelled_booking_with_open_refund(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Dave Kim")
    phone = await on_the_phone(parent)
    leo = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'beginner' WHERE id = $1", [leo["id"]])
    lesson = await world.lesson(teacher, kind="group", capacity=6, audience="all", priceCents=9000, methods=["cash"])
    made = await api.post(
        "/v1/bookings", headers=_new(phone), json={"sessionId": await _session_id(lesson["offering"]["id"]), "playerIds": [leo["id"]], "method": "cash"}
    )
    assert made.status_code == 201, made.text[:300]
    bid = made.json()["booking"]["id"]
    cancelled = await api.post(f"/v1/bookings/{bid}/cancel", headers=_new(phone), json={})
    assert cancelled.status_code == 200, cancelled.text[:300]
    [booking] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [bid])
    assert booking["status"] == "cancelled"
    await db.db.query(
        "INSERT INTO payments (id, provider_id, payer_user_id, purpose, booking_id, amount_cents, mode, status, processor,"
        " idempotency_key, refund_requested_cents) VALUES ($1, $2, $3, 'booking', $4, 9000, 'checkout', 'succeeded', 'dev', $1, 9000)",
        [f"pmt_refund_{bid[-8:]}", teacher["providerId"], parent["userId"], bid],
    )
    refunds = await db.db.query("SELECT refund_requested_cents FROM payments WHERE booking_id = $1 AND refund_requested_cents > 0", [bid])
    assert len(refunds) >= 1
    await _rename(api, parent, leo["id"], "Owen Kim")
    [renamed] = await db.db.query("SELECT player_name FROM bookings WHERE id = $1", [bid])
    assert renamed["player_name"] == "Owen Kim"
