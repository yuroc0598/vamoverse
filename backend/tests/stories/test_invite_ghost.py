from datetime import datetime, timedelta
from uuid import uuid4

import httpx

from app.core import db
from app.domains.bookings.service.allocation_holds import expire_holds
from app.domains.connections.service.connections import accept_request, request_connection
from app.domains.find.repo import slot_search as find_slots
from app.domains.schedule.service.start_times import busy_between
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


def _once(headers: dict[str, str]) -> dict[str, str]:
    return {**headers, "Idempotency-Key": uuid4().hex}


async def _invite(api: httpx.AsyncClient, teacher: dict, parent: dict) -> tuple[str, str]:
    asked = await request_connection(db.db, parent, teacher["userId"], None)
    await accept_request(db.db, teacher, asked["requestId"])
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=4000, methods=["cash"], startTime="18:00", forPlayerId=parent["playerId"])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    [booking] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND status = 'invited'", [session["id"]])
    return booking["id"], session["id"]


async def _coach_days_shows(api: httpx.AsyncClient, coach: dict[str, str], session_id: str) -> bool:
    days = await api.get("/v1/coach/calendar/days", headers=coach, params={"from": world.in_days(0), "to": world.in_days(30)})
    assert days.is_success, days.text[:300]
    return session_id in days.text


async def _coach_list_shows(api: httpx.AsyncClient, coach: dict[str, str], session_id: str) -> bool:
    listed = await api.get("/v1/calendar", headers=coach, params={"from": world.in_days(0), "to": world.in_days(30)})
    assert listed.is_success, listed.text[:300]
    return session_id in listed.text


async def _card_updates(api: httpx.AsyncClient, side: dict[str, str], booking_id: str) -> list[dict]:
    found = []
    threads = (await api.get("/v1/threads", headers=side)).json()["items"]
    for thread in threads:
        chat = await api.get(f"/v1/threads/{thread['id']}/messages", headers=side)
        assert chat.status_code == 200, chat.text[:300]
        for m in chat.json()["messages"]:
            update = m.get("update") or {}
            if update.get("bookingId") == booking_id:
                assert (m.get("body") or "").strip(), f"blank card for {booking_id}"
                found.append(update)
    return found


async def _done_texts(api: httpx.AsyncClient, side: dict[str, str], booking_id: str) -> list[str]:
    done = await api.get("/v1/todo", headers=side, params={"includeDone": "true"})
    assert done.is_success, done.text[:300]
    return [c["text"] for c in done.json()["cards"] if c["id"] == f"invite:{booking_id}"]


async def _busy_covers(provider_id: str, at: datetime) -> bool:
    spans = await busy_between(db.db, provider_id, at, at + timedelta(hours=1))
    found = await db.db.query(find_slots.BUSY_SQL, [[provider_id], at, at + timedelta(hours=1), True])
    return any(s["startsAt"] <= at < s["endsAt"] for s in spans + found)


async def _ended_invite_flow(api: httpx.AsyncClient, ender: str) -> None:
    teacher = await world.coach()
    parent = await world.player("Pat Parent")
    coach = await on_the_phone(teacher)
    mine = await on_the_phone(parent)
    booking_id, session_id = await _invite(api, teacher, parent)
    [session] = await db.db.query("SELECT starts_at AS at FROM sessions WHERE id = $1", [session_id])
    assert await _coach_days_shows(api, coach, session_id) is True
    assert await _busy_covers(teacher["providerId"], session["at"]) is True
    if ender == "withdraw":
        ended = await api.post(f"/v1/bookings/{booking_id}/cancel", headers=keyed(coach), json={})
        assert ended.is_success, ended.text[:300]
        assert ended.json()["booking"]["status"] == "cancelled"
    elif ender == "decline":
        ended = await api.post(f"/v1/bookings/{booking_id}/decline-invite", headers=_once(mine), json={"allInSeries": False})
        assert ended.is_success, ended.text[:300]
    else:
        await db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '1 hour' WHERE id = $1", [booking_id])
        assert await expire_holds(db.db) == 1
    assert await db.db.query("SELECT id FROM sessions WHERE id = $1", [session_id]) != []
    seen = await api.get(f"/v1/bookings/{booking_id}", headers=mine)
    assert seen.status_code == 200, seen.text[:300]
    assert seen.json()["booking"]["status"] == {"withdraw": "cancelled", "decline": "declined", "expire": "expired"}[ender]
    assert await _coach_days_shows(api, coach, session_id) is False
    assert await _coach_list_shows(api, coach, session_id) is False
    assert await _busy_covers(teacher["providerId"], session["at"]) is False
    kinds = [u["kind"] for u in await _card_updates(api, coach, booking_id)]
    assert kinds, "coach side lost the card"
    kinds += [u["kind"] for u in await _card_updates(api, mine, booking_id)]
    assert {"withdraw": "invite_cancelled", "decline": "invite_declined", "expire": "invite"}[ender] in kinds
    assert await _done_texts(api, coach, booking_id) != []
    assert await _done_texts(api, mine, booking_id) != []
    warmup = await world.lesson(teacher, kind="private", capacity=1, priceCents=4000, methods=["cash"], startTime="10:00")
    [warmup_session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [warmup["offering"]["id"]])
    booked = await api.post("/v1/bookings", headers=_once(mine), json={"sessionId": warmup_session["id"], "playerIds": [parent["playerId"]], "method": "cash"})
    assert booked.status_code == 201, booked.text[:300]
    invited = await api.post(f"/v1/coach/sessions/{session_id}/invites", headers=keyed(coach), json={"playerId": parent["playerId"]})
    assert invited.is_success, invited.text[:300]
    assert await _coach_days_shows(api, coach, session_id) is True
    [fresh] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND status = 'invited' ORDER BY created_at DESC, id DESC LIMIT 1", [session_id])
    accepted = await api.post(f"/v1/bookings/{fresh['id']}/accept-invite", headers=_once(mine), json={"allInSeries": False, "method": "cash"})
    assert accepted.is_success, accepted.text[:300]
    [now] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [fresh["id"]])
    assert now["status"] == "confirmed"


async def test_withdrawn_invite_hides_the_hour_but_keeps_everything(api: httpx.AsyncClient) -> None:
    await _ended_invite_flow(api, "withdraw")


async def test_declined_invite_hides_the_hour_but_keeps_everything(api: httpx.AsyncClient) -> None:
    await _ended_invite_flow(api, "decline")


async def test_expired_invite_hides_the_hour_but_keeps_everything(api: httpx.AsyncClient) -> None:
    await _ended_invite_flow(api, "expire")


async def test_accepted_then_free_cancel_keeps_the_row(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    parent = await world.player("Pat Parent")
    coach = await on_the_phone(teacher)
    mine = await on_the_phone(parent)
    booking_id, session_id = await _invite(api, teacher, parent)
    accepted = await api.post(f"/v1/bookings/{booking_id}/accept-invite", headers=_once(mine), json={"allInSeries": False, "method": "cash"})
    assert accepted.is_success, accepted.text[:300]
    cancelled = await api.post(f"/v1/bookings/{booking_id}/cancel", headers=keyed(mine), json={})
    assert cancelled.is_success, cancelled.text[:300]
    assert await _coach_days_shows(api, coach, session_id) is True
    assert await _coach_list_shows(api, coach, session_id) is True


async def test_declined_invite_on_open_lesson_keeps_the_row(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    parent = await world.player("Pat Parent")
    coach = await on_the_phone(teacher)
    asked = await request_connection(db.db, parent, teacher["userId"], None)
    await accept_request(db.db, teacher, asked["requestId"])
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=4000, methods=["cash"], startTime="18:00")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    warmup = await world.lesson(teacher, kind="private", capacity=1, priceCents=4000, methods=["cash"], startTime="10:00")
    [warmup_session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [warmup["offering"]["id"]])
    mine = await on_the_phone(parent)
    booked = await api.post("/v1/bookings", headers=_once(mine), json={"sessionId": warmup_session["id"], "playerIds": [parent["playerId"]], "method": "cash"})
    assert booked.status_code == 201, booked.text[:300]
    invited = await api.post(f"/v1/coach/sessions/{session['id']}/invites", headers=keyed(coach), json={"playerId": parent["playerId"]})
    assert invited.is_success, invited.text[:300]
    [booking] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND status = 'invited'", [session["id"]])
    declined = await api.post(f"/v1/bookings/{booking['id']}/decline-invite", headers=_once(mine), json={"allInSeries": False})
    assert declined.is_success, declined.text[:300]
    assert await _coach_days_shows(api, coach, session["id"]) is True


async def test_empty_invite_session_still_shows(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    parent = await world.player("Pat Parent")
    coach = await on_the_phone(teacher)
    asked = await request_connection(db.db, parent, teacher["userId"], None)
    await accept_request(db.db, teacher, asked["requestId"])
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=4000, methods=["cash"], startTime="18:00", forPlayerId=parent["playerId"])
    [offering] = await db.db.query("SELECT id, visibility FROM offerings WHERE id = $1", [lesson["offering"]["id"]])
    assert offering["visibility"] == "invite"
    await db.db.query("DELETE FROM bookings WHERE offering_id = $1", [offering["id"]])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [offering["id"]])
    assert await _coach_days_shows(api, coach, session["id"]) is True
