from __future__ import annotations

from uuid import uuid4

import httpx

from app.core import db
from app.core.db import tx
from app.domains.bookings.coach_schemas import AddPlayer
from app.domains.bookings.service import coach_sessions as coach_sessions_svc
from app.domains.bookings.service import request_cards as cards_svc
from app.domains.bookings.service.allocation import promote_waitlist
from app.domains.schedule.service.sessions import require_session
from tests import world
from tests.api.people import on_the_phone, refusal


async def _coach(name: str = "Alex Rivera") -> dict:
    teacher = await world.coach(name)
    await db.db.query(
        "UPDATE providers SET stripe_account_id = 'acct_test_w1_ts', charges_enabled = true,"
        " venmo_handle = 'coach', zelle_contact = 'coach@example.com' WHERE id = $1",
        [teacher["providerId"]],
    )
    return teacher


async def _offered(teacher: dict, payer: dict) -> tuple[str, str]:
    group = await world.lesson(teacher, capacity=1, priceCents=4000, methods=["venmo"])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    seat = await world.booked(await world.player("Seat Sam"), session["id"], method="venmo")
    made = await world.booked(payer, session["id"], method="venmo")
    async with tx() as t:
        await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE id = $1", [seat["booking"]["id"]])
        await promote_waitlist(t, await require_session(t, session["id"]))
    place = await cards_svc.read_wait_place(db.db, made["booking"]["id"], "family")
    assert place["state"] == "offered"
    return made["booking"]["id"], place["version"]


_INVITE_HOUR = {"n": 10}


async def _invited(teacher: dict, payer: dict) -> str:
    _INVITE_HOUR["n"] += 1
    group = await world.lesson(teacher, capacity=8, priceCents=4000, methods=["venmo"], startTime=f"{_INVITE_HOUR['n']:02d}:00")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    _INVITE_HOUR["n"] += 1
    first = await world.lesson(teacher, capacity=8, priceCents=0, startTime=f"{_INVITE_HOUR['n']:02d}:00")
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [first["offering"]["id"]])
    await world.booked(payer, row["id"])
    placed = await coach_sessions_svc.add_player_to_session(
        db.db, teacher["providerId"], session["id"], AddPlayer(player_id=payer["playerId"], all_future=False)
    )
    return placed["results"][0]["bookingId"]


def _sent_of(booking_id: str) -> tuple:
    return (booking_id,)


async def test_take_legacy_shape_books_without_report(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    payer = await world.player("Legacy Lea")
    booking_id, version = await _offered(teacher, payer)
    mine = await on_the_phone(payer)
    answer = await api.post(
        f"/v1/bookings/{booking_id}/take-offer", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"version": version, "method": "venmo"}
    )
    assert answer.status_code == 200, answer.text[:300]
    assert answer.json()["next"] == "confirmed"
    [row] = await db.db.query('SELECT status, sent_at AS "at" FROM bookings WHERE id = $1', [booking_id])
    assert (row["status"], row["at"]) == ("confirmed", None)


async def test_take_pick_then_last_tap_then_repeat(api: httpx.AsyncClient) -> None:
    teacher = await _coach("Tap Tess")
    payer = await world.player("Tap Tess")
    booking_id, version = await _offered(teacher, payer)
    mine = await on_the_phone(payer)
    pick = await api.post(
        f"/v1/bookings/{booking_id}/take-offer", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"version": version, "method": "venmo", "sent": False}
    )
    assert pick.status_code == 200, pick.text[:300]
    assert pick.json()["next"] == "mark_sent"
    last = await api.post(
        f"/v1/bookings/{booking_id}/take-offer", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"version": version, "method": "venmo", "sent": True}
    )
    assert last.status_code == 200, last.text[:300]
    assert last.json()["next"] == "confirmed"
    again = await api.post(
        f"/v1/bookings/{booking_id}/take-offer", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"version": version, "method": "venmo", "sent": True}
    )
    assert refusal(again) == (409, "conflict", "not_offered")
    [row] = await db.db.query('SELECT status, sent_at AS "at", sent_cents AS "c" FROM bookings WHERE id = $1', [booking_id])
    assert (row["status"], row["at"] is not None, row["c"]) == ("confirmed", True, 4000)
    keys = await db.db.query(r"SELECT DISTINCT event_key FROM messages WHERE event_key LIKE 'payment\_sent:%' AND subject_id = $1", [booking_id])
    assert len(keys) == 1
    rows = await db.db.query("SELECT count(*) AS n FROM messages WHERE event_key = $1", [keys[0]["event_key"]])
    assert rows[0]["n"] == 2


async def test_take_expired_says_no_in_all_rows(api: httpx.AsyncClient) -> None:
    teacher = await _coach("Expire Eva")
    for tag, body in (("legacy", {"method": "venmo"}), ("pick", {"method": "venmo", "sent": False}), ("last", {"method": "venmo", "sent": True})):
        payer = await world.player(f"Expire {tag}")
        booking_id, version = await _offered(teacher, payer)
        await db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '1 minute' WHERE id = $1", [booking_id])
        mine = await on_the_phone(payer)
        answer = await api.post(f"/v1/bookings/{booking_id}/take-offer", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"version": version, **body})
        assert refusal(answer) == (409, "conflict", "offer_expired"), tag
        [row] = await db.db.query('SELECT status, sent_at AS "at" FROM bookings WHERE id = $1', [booking_id])
        assert (row["status"], row["at"]) == ("expired", None), tag


async def test_accept_legacy_shape_books_without_report(api: httpx.AsyncClient) -> None:
    teacher = await _coach("Accept Al")
    payer = await world.player("Accept Amy")
    booking_id = await _invited(teacher, payer)
    mine = await on_the_phone(payer)
    answer = await api.post(
        f"/v1/bookings/{booking_id}/accept-invite", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"allInSeries": False, "method": "venmo"}
    )
    assert answer.status_code == 200, answer.text[:300]
    assert answer.json()["confirmed"] == 1
    [row] = await db.db.query('SELECT status, sent_at AS "at" FROM bookings WHERE id = $1', [booking_id])
    assert (row["status"], row["at"]) == ("confirmed", None)


async def test_accept_pick_then_last_tap_then_repeat(api: httpx.AsyncClient) -> None:
    teacher = await _coach("Accept Ann")
    payer = await world.player("Accept Ann")
    booking_id = await _invited(teacher, payer)
    mine = await on_the_phone(payer)
    pick = await api.post(
        f"/v1/bookings/{booking_id}/accept-invite",
        headers={**mine, "Idempotency-Key": uuid4().hex},
        json={"allInSeries": False, "method": "venmo", "sent": False},
    )
    assert pick.status_code == 200, pick.text[:300]
    assert pick.json()["confirmed"] == 0
    last = await api.post(
        f"/v1/bookings/{booking_id}/accept-invite",
        headers={**mine, "Idempotency-Key": uuid4().hex},
        json={"allInSeries": False, "method": "venmo", "sent": True},
    )
    assert last.status_code == 200, last.text[:300]
    assert last.json()["confirmed"] == 1
    again = await api.post(
        f"/v1/bookings/{booking_id}/accept-invite",
        headers={**mine, "Idempotency-Key": uuid4().hex},
        json={"allInSeries": False, "method": "venmo", "sent": True},
    )
    assert again.status_code == 409, again.text[:300]
    [row] = await db.db.query('SELECT status, sent_at AS "at", sent_cents AS "c" FROM bookings WHERE id = $1', [booking_id])
    assert (row["status"], row["at"] is not None, row["c"]) == ("confirmed", True, 4000)


async def test_accept_expired_says_no_in_all_rows(api: httpx.AsyncClient) -> None:
    teacher = await _coach("Expiry Eli")
    for tag, body in (("legacy", {"method": "venmo"}), ("pick", {"method": "venmo", "sent": False}), ("last", {"method": "venmo", "sent": True})):
        payer = await world.player(f"Expiry {tag}")
        booking_id = await _invited(teacher, payer)
        await db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '1 minute' WHERE id = $1", [booking_id])
        mine = await on_the_phone(payer)
        answer = await api.post(
            f"/v1/bookings/{booking_id}/accept-invite", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"allInSeries": False, **body}
        )
        assert refusal(answer) == (409, "conflict", "offer_expired"), tag
        [row] = await db.db.query('SELECT status, sent_at AS "at" FROM bookings WHERE id = $1', [booking_id])
        assert row["at"] is None, tag
        assert row["status"] == "invited", tag
