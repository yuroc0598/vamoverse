from uuid import uuid4

import httpx
import pytest_asyncio

from app.core import db
from app.main import app
from tests import world
from tests.api.people import HERE, on_the_phone
from tests.coverage import recorded
from tests.perf import counted


@pytest_asyncio.fixture
async def api(database: db.Db):
    transport = recorded(httpx.ASGITransport(app=app, raise_app_exceptions=False))
    async with httpx.AsyncClient(transport=transport, base_url=HERE) as client:
        yield client


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _verified_coach(name: str = "Alex Rivera"):
    teacher = await world.coach(name)
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    return teacher


async def _session_id(offering_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [offering_id])
    return row["id"]


async def _self_player_id(user_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [user_id])
    return row["id"]


_FEEDERS: dict[str, str] = {}


async def _ensure_client(api: httpx.AsyncClient, teacher, parent: dict, player_id: str) -> None:
    if parent["userId"] in _FEEDERS:
        return
    feeder = await world.lesson(teacher, kind="group", capacity=40, audience="all", startDate=world.in_days(9))
    feeder_sid = await _session_id(feeder["offering"]["id"])
    phone = await on_the_phone(parent)
    body: dict = {"sessionId": feeder_sid, "playerIds": [player_id]} if player_id != await _self_player_id(parent["userId"]) else {"sessionId": feeder_sid}
    first = await api.post("/v1/bookings", headers=_new(phone), json=body)
    assert first.status_code == 201, first.text[:200]
    _FEEDERS[parent["userId"]] = feeder_sid


async def _invite_to_session(api: httpx.AsyncClient, teacher, parent: dict, session_id: str, player_id: str) -> str:
    await _ensure_client(api, teacher, parent, player_id)
    made = await api.post(f"/v1/coach/sessions/{session_id}/players", headers=_new(await on_the_phone(teacher)), json={"playerId": player_id})
    assert made.status_code == 201, made.text[:200]
    assert "skipped" not in made.text, made.text[:300]
    [row] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [session_id, player_id])
    return row["id"]


async def _camp_invite(api: httpx.AsyncClient, teacher, parent: dict, player_id: str, price_cents: int = 5000) -> tuple[str, str]:
    from app.domains.events.schemas import NewEvent
    from app.domains.events.service.host_events import create_event, publish_event

    await _ensure_client(api, teacher, parent, player_id)
    assert teacher["providerId"] is not None
    data = {
        "kind": "camp",
        "title": "Junior Camp",
        "audience": "all",
        "capacity": 20,
        "schedule": {"startDate": world.in_days(4), "endDate": world.in_days(6), "startTime": "09:00", "endTime": "12:00"},
        "locationName": "Central Park Courts",
        "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        "methods": ["cash"],
        "options": [{"label": "Whole camp", "priceCents": price_cents}],
    }
    made = await create_event(db.db, teacher["providerId"], teacher, NewEvent.model_validate(data))
    await publish_event(db.db, teacher, made["event"]["id"])
    sent = await api.post(
        f"/v1/host/events/{made['event']['id']}/options/{made['options'][0]['id']}/invites",
        headers=_new(await on_the_phone(teacher)),
        json={"playerId": player_id},
    )
    assert sent.status_code == 201, sent.text[:300]
    return sent.json()["registrationId"], made["event"]["id"]


async def test_lesson_invite_for_self(api: httpx.AsyncClient, database: db.Db) -> None:
    from app.domains.bookings.service.invite_facts import load_invite_facts

    teacher = await _verified_coach()
    parent = await world.player("Maya Chen")
    lesson = await world.lesson(teacher, kind="private", capacity=1, title="Private")
    booking_id = await _invite_to_session(api, teacher, parent, await _session_id(lesson["offering"]["id"]), await _self_player_id(parent["userId"]))
    [card] = (await load_invite_facts(db.db, parent["userId"], [booking_id])).values()
    assert (card["inviteId"], card["kind"], card["bookingId"], card["registrationId"]) == (booking_id, "lesson", booking_id, None)
    assert (card["title"], card["priceCents"], card["invitedBy"]) == ("Private", 0, "Alex Rivera")
    assert card["forPlayer"] is None and card["state"] == "waiting" and card["answerBy"] is not None
    assert card["allowed"] == ["accept", "decline"]


async def test_coach_reader_gets_cancel(api: httpx.AsyncClient, database: db.Db) -> None:
    from app.domains.bookings.service.invite_facts import load_invite_facts

    teacher = await _verified_coach()
    parent = await world.player("Maya Chen")
    lesson = await world.lesson(teacher, kind="group", title="Clinic", audience="all")
    booking_id = await _invite_to_session(api, teacher, parent, await _session_id(lesson["offering"]["id"]), await _self_player_id(parent["userId"]))
    [card] = (await load_invite_facts(db.db, teacher["userId"], [booking_id])).values()
    assert card["kind"] == "group" and card["forPlayer"] == {"playerId": await _self_player_id(parent["userId"]), "name": "Maya Chen"}
    assert card["state"] == "waiting" and card["allowed"] == ["cancel"]


async def test_stranger_gets_no_entry(api: httpx.AsyncClient, database: db.Db) -> None:
    from app.domains.bookings.service.invite_facts import load_invite_facts

    teacher = await _verified_coach()
    parent = await world.player("Maya Chen")
    lesson = await world.lesson(teacher, kind="private", capacity=1, title="Private")
    booking_id = await _invite_to_session(api, teacher, parent, await _session_id(lesson["offering"]["id"]), await _self_player_id(parent["userId"]))
    stranger = await world.player("Sam Seeker")
    assert await load_invite_facts(db.db, stranger["userId"], [booking_id]) == {}


async def test_blocked_pair_sees_blocked_state(api: httpx.AsyncClient, database: db.Db) -> None:
    from app.core.db import tx
    from app.domains.bookings.service.invite_facts import load_invite_facts
    from app.domains.students.service.blocks import block_user

    teacher = await _verified_coach()
    parent = await world.player("Maya Chen")
    lesson = await world.lesson(teacher, kind="private", capacity=1, title="Private")
    booking_id = await _invite_to_session(api, teacher, parent, await _session_id(lesson["offering"]["id"]), await _self_player_id(parent["userId"]))
    async with tx() as t:
        await block_user(t, parent["userId"], teacher["userId"])
    [card] = (await load_invite_facts(db.db, parent["userId"], [booking_id])).values()
    assert card["state"] == "blocked" and card["allowed"] == [] and card["answerBy"] is None


async def test_junior_invite_names_the_child(api: httpx.AsyncClient, database: db.Db) -> None:
    from app.domains.bookings.service.invite_facts import load_invite_facts

    teacher = await _verified_coach()
    parent = await world.player("Dave Kim")
    junior = await world.junior(parent, "Noah Kim", 2015)
    await db.db.query("UPDATE players SET tier = 'beginner' WHERE id = $1", [junior["id"]])
    lesson = await world.lesson(teacher, kind="group", title="Clinic", audience="all")
    booking_id = await _invite_to_session(api, teacher, parent, await _session_id(lesson["offering"]["id"]), junior["id"])
    [card] = (await load_invite_facts(db.db, parent["userId"], [booking_id])).values()
    assert card["forPlayer"] == {"playerId": junior["id"], "name": "Noah Kim"} and card["state"] == "waiting"


async def test_accepted_and_declined_invites(api: httpx.AsyncClient, database: db.Db) -> None:
    from app.domains.bookings.service.invite_facts import load_invite_facts

    teacher = await _verified_coach()
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    first = await world.lesson(teacher, kind="private", capacity=1, title="One", startDate=world.in_days(2))
    second = await world.lesson(teacher, kind="private", capacity=1, title="Two", startDate=world.in_days(3))
    mine = await _self_player_id(parent["userId"])
    yes = await _invite_to_session(api, teacher, parent, await _session_id(first["offering"]["id"]), mine)
    no = await _invite_to_session(api, teacher, parent, await _session_id(second["offering"]["id"]), mine)
    assert (await api.post(f"/v1/bookings/{yes}/accept-invite", headers=_new(phone), json={})).status_code == 200
    assert (await api.post(f"/v1/bookings/{no}/decline-invite", headers=_new(phone), json={})).status_code == 200
    cards = await load_invite_facts(db.db, parent["userId"], [yes, no])
    assert (cards[yes]["state"], cards[yes]["allowed"], cards[yes]["answerBy"]) == ("accepted", [], None)
    assert (cards[no]["state"], cards[no]["allowed"], cards[no]["answerBy"]) == ("declined", [], None)


async def test_stopped_series_hides_accept_but_keeps_decline(api: httpx.AsyncClient, database: db.Db) -> None:
    from app.domains.bookings.service.invite_facts import load_invite_facts

    teacher = await _verified_coach()
    parent = await world.player("Maya Chen")
    lesson = await world.lesson(teacher, kind="private", capacity=1, title="Private")
    booking_id = await _invite_to_session(api, teacher, parent, await _session_id(lesson["offering"]["id"]), await _self_player_id(parent["userId"]))
    await db.db.query("UPDATE offerings SET status = 'archived' WHERE id = $1", [lesson["offering"]["id"]])
    [card] = (await load_invite_facts(db.db, parent["userId"], [booking_id])).values()
    assert card["state"] == "waiting" and card["allowed"] == ["decline"]


async def test_past_invite_is_expired(api: httpx.AsyncClient, database: db.Db) -> None:
    from app.domains.bookings.service.invite_facts import load_invite_facts

    teacher = await _verified_coach()
    parent = await world.player("Maya Chen")
    lesson = await world.lesson(teacher, kind="private", capacity=1, title="Private")
    session_id = await _session_id(lesson["offering"]["id"])
    booking_id = await _invite_to_session(api, teacher, parent, session_id, await _self_player_id(parent["userId"]))
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session_id])
    [card] = (await load_invite_facts(db.db, parent["userId"], [booking_id])).values()
    assert card["state"] == "expired" and card["allowed"] == []


async def test_camp_invite_lists_days_and_price(api: httpx.AsyncClient, database: db.Db) -> None:
    from app.domains.bookings.service.invite_facts import load_invite_facts

    teacher = await _verified_coach()
    parent = await world.player("Dave Kim")
    junior = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'beginner' WHERE id = $1", [junior["id"]])
    registration_id, _ = await _camp_invite(api, teacher, parent, junior["id"])
    [card] = (await load_invite_facts(db.db, parent["userId"], [registration_id])).values()
    assert (card["inviteId"], card["kind"], card["registrationId"], card["bookingId"]) == (registration_id, "camp", registration_id, None)
    assert card["forPlayer"] == {"playerId": junior["id"], "name": "Leo Kim"}
    assert card["state"] == "waiting" and card["allowed"] == ["sign_up", "decline"] and card["priceCents"] == 5000
    assert len(card["days"]) == 3


async def test_cancelled_camp_day_shrinks_the_invite(api: httpx.AsyncClient, database: db.Db) -> None:
    from app.domains.bookings.service.invite_facts import load_invite_facts

    teacher = await _verified_coach()
    parent = await world.player("Dave Kim")
    junior = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'beginner' WHERE id = $1", [junior["id"]])
    registration_id, event_id = await _camp_invite(api, teacher, parent, junior["id"])
    [day] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at LIMIT 1", [event_id])
    cancelled = await api.post(f"/v1/host/events/{event_id}/days/{day['id']}/cancel", headers=_new(await on_the_phone(teacher)), json={"reason": "weather"})
    assert cancelled.status_code == 200, cancelled.text[:300]
    [card] = (await load_invite_facts(db.db, parent["userId"], [registration_id])).values()
    assert len(card["days"]) == 2 and card["priceCents"] < 5000


async def test_camp_invite_accepted_and_declined(api: httpx.AsyncClient, database: db.Db) -> None:
    from app.domains.bookings.service.invite_facts import load_invite_facts

    teacher = await _verified_coach()
    parent = await world.player("Dave Kim")
    phone = await on_the_phone(parent)
    junior = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'beginner' WHERE id = $1", [junior["id"]])
    yes, yes_event = await _camp_invite(api, teacher, parent, junior["id"])
    no, _ = await _camp_invite(api, teacher, parent, junior["id"])
    [option] = await db.db.query("SELECT option_id FROM event_registrations WHERE id = $1", [yes])
    signed = await api.post(
        f"/v1/events/{yes_event}/registrations", headers=_new(phone), json={"optionId": option["option_id"], "playerId": junior["id"], "photoConsent": True}
    )
    assert signed.status_code == 201, signed.text[:300]
    assert (await api.post(f"/v1/registrations/{no}/decline", headers=_new(phone), json={})).status_code == 200
    cards = await load_invite_facts(db.db, parent["userId"], [yes, no])
    assert (cards[yes]["state"], cards[yes]["allowed"]) == ("accepted", [])
    assert (cards[no]["state"], cards[no]["allowed"]) == ("declined", [])


async def test_invite_facts_cost_the_same_for_one_or_many(api: httpx.AsyncClient, database: db.Db) -> None:
    from app.domains.bookings.service.invite_facts import load_invite_facts

    teacher = await _verified_coach()
    parent = await world.player("Maya Chen")
    mine = await _self_player_id(parent["userId"])
    ids = []
    for day in (2, 3, 4, 5):
        lesson = await world.lesson(teacher, kind="private", capacity=1, title=f"Day {day}", startDate=world.in_days(day))
        ids.append(await _invite_to_session(api, teacher, parent, await _session_id(lesson["offering"]["id"]), mine))
    async with counted() as one:
        await load_invite_facts(db.db, parent["userId"], ids[:1])
    async with counted() as many:
        await load_invite_facts(db.db, parent["userId"], ids)
    assert len(many) == len(one)


async def test_blocked_cards_keep_the_old_name(api: httpx.AsyncClient, database: db.Db) -> None:
    from app.core.db import tx
    from app.domains.bookings.service.invite_facts import load_invite_facts
    from app.domains.students.service.blocks import block_user

    teacher = await _verified_coach()
    parent = await world.player("Maya Chen")
    mine = await _self_player_id(parent["userId"])
    lesson = await world.lesson(teacher, kind="private", capacity=1, title="Private")
    booking_id = await _invite_to_session(api, teacher, parent, await _session_id(lesson["offering"]["id"]), mine)
    junior = await world.junior(parent, "Leo Chen", 2016)
    await db.db.query("UPDATE players SET tier = 'beginner' WHERE id = $1", [junior["id"]])
    registration_id, _ = await _camp_invite(api, teacher, parent, junior["id"])
    async with tx() as t:
        await block_user(t, parent["userId"], teacher["userId"])
    await db.db.query("UPDATE players SET display_name = 'Maya Renamed' WHERE id = $1", [mine])
    await db.db.query("UPDATE players SET display_name = 'Leo Renamed' WHERE id = $1", [junior["id"]])
    cards = await load_invite_facts(db.db, teacher["userId"], [booking_id, registration_id])
    assert cards[booking_id]["forPlayer"] == {"playerId": mine, "name": "Maya Chen"}
    assert cards[registration_id]["forPlayer"] == {"playerId": junior["id"], "name": "Leo Chen"}


async def test_lesson_answer_by_reads_stored_expiry(api: httpx.AsyncClient, database: db.Db) -> None:
    from app.domains.bookings.service.invite_facts import load_invite_facts

    teacher = await _verified_coach()
    parent = await world.player("Maya Chen")
    lesson = await world.lesson(teacher, kind="private", capacity=1, title="Private", startDate=world.in_days(5))
    booking_id = await _invite_to_session(api, teacher, parent, await _session_id(lesson["offering"]["id"]), await _self_player_id(parent["userId"]))
    await db.db.query("UPDATE bookings SET offer_expires_at = now() + interval '1 hour' WHERE id = $1", [booking_id])
    [card] = (await load_invite_facts(db.db, parent["userId"], [booking_id])).values()
    [row] = await db.db.query("SELECT offer_expires_at FROM bookings WHERE id = $1", [booking_id])
    assert card["answerBy"] == row["offer_expires_at"]


async def test_cancelled_camp_invite_state(api: httpx.AsyncClient, database: db.Db) -> None:
    from app.domains.bookings.service.invite_facts import load_invite_facts

    teacher = await _verified_coach("Alex Camp")
    parent = await world.player("Dave Camp")
    kid = await world.junior(parent, "Leo Camp", 2016)
    reg_id, event_id = await _camp_invite(api, teacher, parent, kid["id"])
    await db.db.query("UPDATE events SET status = 'cancelled' WHERE id = $1", [event_id])
    [card] = (await load_invite_facts(db.db, parent["userId"], [reg_id])).values()
    assert card["state"] == "event_cancelled" and card["allowed"] == []
    assert card["title"] == "Junior Camp"
    [coach_card] = (await load_invite_facts(db.db, teacher["userId"], [reg_id])).values()
    assert coach_card["state"] == "event_cancelled" and coach_card["allowed"] == []


async def test_cancelled_camp_invite_done_both_sides(api: httpx.AsyncClient, database: db.Db) -> None:
    from app.core.db import tx
    from app.domains.todo.service.invite_endings import write_invite_ended

    teacher = await _verified_coach("Alex Done")
    parent = await world.player("Dave Done")
    kid = await world.junior(parent, "Leo Done", 2016)
    reg_id, _ = await _camp_invite(api, teacher, parent, kid["id"])
    async with tx() as t:
        await write_invite_ended(t, "event_cancelled", registration_id=reg_id)
    [family] = await db.db.query("SELECT title, outcome FROM todo_done WHERE user_id = $1 AND item_id = $2", [parent["userId"], f"event_invite:{reg_id}"])
    assert (family["title"], family["outcome"]) == ("Alex invited Leo to Junior Camp", "Junior Camp was cancelled. No days remain.")
    [coach] = await db.db.query("SELECT title, outcome FROM todo_done WHERE user_id = $1 AND item_id = $2", [teacher["userId"], f"event_invite:{reg_id}"])
    assert (coach["title"], coach["outcome"]) == ("Leo was invited to Junior Camp", "Junior Camp was cancelled. No days remain.")


async def test_cancelled_one_day_camp_drops_second_sentence(api: httpx.AsyncClient, database: db.Db) -> None:
    from app.core.db import tx
    from app.domains.events.schemas import NewEvent
    from app.domains.events.service.host_events import create_event, publish_event
    from app.domains.todo.service.invite_endings import write_invite_ended

    teacher = await _verified_coach("Alex One")
    parent = await world.player("Dave One")
    kid = await world.junior(parent, "Leo One", 2017)
    [player_id] = [kid["id"]]
    await _ensure_client(api, teacher, parent, player_id)
    data = {
        "kind": "camp",
        "title": "One Day",
        "audience": "all",
        "capacity": 20,
        "schedule": {"startDate": world.in_days(5), "endDate": world.in_days(5), "startTime": "09:00", "endTime": "12:00"},
        "locationName": "Central Park Courts",
        "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        "methods": ["cash"],
        "options": [{"label": "Whole camp", "priceCents": 8500}],
    }
    made = await create_event(db.db, teacher["providerId"], teacher, NewEvent.model_validate(data))
    await publish_event(db.db, teacher, made["event"]["id"])
    sent = await api.post(
        f"/v1/host/events/{made['event']['id']}/options/{made['options'][0]['id']}/invites",
        headers=_new(await on_the_phone(teacher)),
        json={"playerId": player_id},
    )
    assert sent.status_code == 201, sent.text[:300]
    reg_id = sent.json()["registrationId"]
    async with tx() as t:
        await write_invite_ended(t, "event_cancelled", registration_id=reg_id)
    [family] = await db.db.query("SELECT outcome FROM todo_done WHERE user_id = $1 AND item_id = $2", [parent["userId"], f"event_invite:{reg_id}"])
    assert family["outcome"] == "One Day was cancelled."


async def test_blocked_lesson_invite_carries_block_reason(api: httpx.AsyncClient, database: db.Db) -> None:
    from app.domains.bookings.service.blocks import end_everything_between
    from app.domains.bookings.service.invite_facts import load_invite_facts

    teacher = await _verified_coach()
    parent = await world.player("Maya Block")
    lesson = await world.lesson(teacher, kind="private", capacity=1, title="Private")
    booking_id = await _invite_to_session(api, teacher, parent, await _session_id(lesson["offering"]["id"]), await _self_player_id(parent["userId"]))
    await end_everything_between(db.db, teacher["userId"], parent["userId"])
    [card] = (await load_invite_facts(db.db, parent["userId"], [booking_id])).values()
    assert (card["state"], card["endReason"], card["allowed"]) == ("expired", "unavailable", [])
    [row] = await db.db.query("SELECT status, invite_end_reason FROM bookings WHERE id = $1", [booking_id])
    assert (row["status"], row["invite_end_reason"]) == ("expired", "block")


async def test_blocked_camp_invite_carries_block_reason(api: httpx.AsyncClient, database: db.Db) -> None:
    from app.domains.bookings.service.blocks import end_everything_between
    from app.domains.bookings.service.invite_facts import load_invite_facts

    teacher = await _verified_coach()
    parent = await world.player("Leo Block")
    registration_id, _event_id = await _camp_invite(api, teacher, parent, await _self_player_id(parent["userId"]))
    await end_everything_between(db.db, teacher["userId"], parent["userId"])
    [card] = (await load_invite_facts(db.db, parent["userId"], [registration_id])).values()
    assert (card["state"], card["endReason"], card["allowed"]) == ("expired", "unavailable", [])


async def test_expired_invite_without_reason_stays_plain(api: httpx.AsyncClient, database: db.Db) -> None:
    from app.domains.bookings.service.invite_facts import load_invite_facts

    teacher = await _verified_coach()
    parent = await world.player("Noa Block")
    lesson = await world.lesson(teacher, kind="private", capacity=1, title="Private")
    booking_id = await _invite_to_session(api, teacher, parent, await _session_id(lesson["offering"]["id"]), await _self_player_id(parent["userId"]))
    await db.db.query("UPDATE bookings SET status = 'expired' WHERE id = $1", [booking_id])
    [card] = (await load_invite_facts(db.db, parent["userId"], [booking_id])).values()
    assert (card["state"], card["endReason"]) == ("expired", None)


async def test_last_day_cancelled_ends_invite_as_cancelled(api: httpx.AsyncClient, database: db.Db) -> None:
    from app.core.db import tx
    from app.domains.bookings.service.invite_facts import load_invite_facts
    from app.domains.todo.service.invite_endings import write_invite_ended

    teacher = await _verified_coach("Alex Days")
    parent = await world.player("Dave Days")
    junior = await world.junior(parent, "Leo Days", 2016)
    await db.db.query("UPDATE players SET tier = 'beginner' WHERE id = $1", [junior["id"]])
    reg_id, event_id = await _camp_invite(api, teacher, parent, junior["id"], price_cents=25500)
    days = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at", [event_id])
    assert len(days) == 3

    async def cancel_day(day_id: str) -> None:
        gone = await api.post(f"/v1/host/events/{event_id}/days/{day_id}/cancel", headers=_new(await on_the_phone(teacher)), json={"reason": "weather"})
        assert gone.status_code == 200, gone.text[:300]

    for day in days[:2]:
        await cancel_day(day["id"])
    [card] = (await load_invite_facts(db.db, parent["userId"], [reg_id])).values()
    assert card["state"] == "waiting" and card["priceCents"] == 8500
    await cancel_day(days[2]["id"])
    await db.db.query("UPDATE event_registrations SET status = 'expired', invite_end_reason = 'event_cancelled' WHERE id = $1", [reg_id])
    [card] = (await load_invite_facts(db.db, parent["userId"], [reg_id])).values()
    assert card["state"] == "event_cancelled" and card["allowed"] == []
    [coach_card] = (await load_invite_facts(db.db, teacher["userId"], [reg_id])).values()
    assert coach_card["state"] == "event_cancelled" and coach_card["allowed"] == []
    async with tx() as t:
        await write_invite_ended(t, "event_cancelled", registration_id=reg_id)
    [family] = await db.db.query("SELECT outcome FROM todo_done WHERE user_id = $1 AND item_id = $2", [parent["userId"], f"event_invite:{reg_id}"])
    [organizer] = await db.db.query("SELECT outcome FROM todo_done WHERE user_id = $1 AND item_id = $2", [teacher["userId"], f"event_invite:{reg_id}"])
    assert family["outcome"] == organizer["outcome"] == "Junior Camp was cancelled. No days remain."


async def test_expired_before_last_day_stays_expired(api: httpx.AsyncClient, database: db.Db) -> None:
    from app.domains.bookings.service.invite_facts import load_invite_facts

    teacher = await _verified_coach("Alex Old")
    parent = await world.player("Dave Old")
    junior = await world.junior(parent, "Leo Old", 2016)
    await db.db.query("UPDATE players SET tier = 'beginner' WHERE id = $1", [junior["id"]])
    reg_id, event_id = await _camp_invite(api, teacher, parent, junior["id"])
    await db.db.query("UPDATE event_registrations SET status = 'expired' WHERE id = $1", [reg_id])
    days = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at", [event_id])
    for day in days:
        gone = await api.post(f"/v1/host/events/{event_id}/days/{day['id']}/cancel", headers=_new(await on_the_phone(teacher)), json={"reason": "weather"})
        assert gone.status_code == 200, gone.text[:300]
    [card] = (await load_invite_facts(db.db, parent["userId"], [reg_id])).values()
    assert card["state"] == "expired"
