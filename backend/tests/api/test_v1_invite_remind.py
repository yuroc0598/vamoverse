from __future__ import annotations

from uuid import uuid4

import httpx

from app.core import db
from app.domains.bookings.coach_schemas import InvitePlayer
from app.domains.bookings.service import coach_sessions as coach_svc
from tests import world
from tests.api.people import on_the_phone, refusal


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _client(teacher: dict, payer: dict) -> None:
    await db.db.query("UPDATE providers SET venmo_handle = 'coach' WHERE id = $1", [teacher["providerId"]])
    feeder = await world.lesson(teacher, kind="group", capacity=40, startDate=world.in_days(9))
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [feeder["offering"]["id"]])
    await world.booked(payer, row["id"], method="venmo")


async def _invited(teacher: dict, payer: dict, name: str = "Ned New") -> tuple[str, str]:
    solo = await world.lesson(teacher, kind="group", capacity=8, priceCents=4000, methods=["venmo"], title=name)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [solo["offering"]["id"]])
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [payer["userId"]])
    placed = await coach_svc.invite_to_session(db.db, teacher["providerId"], session["id"], InvitePlayer(player_id=me["id"]))
    return placed["bookingId"], session["id"]


async def _lines(teacher: dict, payer: dict) -> list[tuple]:
    [thread] = await db.db.query(
        "SELECT id FROM conversations WHERE provider_id = $1 AND direct_user_id = $2 AND kind = 'direct'",
        [teacher["providerId"], payer["userId"]],
    )
    rows = await db.db.query("SELECT audience, body, update_kind FROM messages WHERE conversation_id = $1 ORDER BY created_at, audience", [thread["id"]])
    return [(r["audience"], r["body"], r["update_kind"]) for r in rows]


async def _roster_entry(api: httpx.AsyncClient, teacher: dict, session_id: str, booking_id: str) -> dict:
    seen = await api.get(f"/v1/coach/sessions/{session_id}/roster", headers=await on_the_phone(teacher))
    assert seen.status_code == 200, seen.text[:200]
    [entry] = [e for e in seen.json()["items"] if e["bookingId"] == booking_id]
    return entry


async def test_invite_remind_flow(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Remy Mind")
    payer = await world.player("Ned New")
    await _client(teacher, payer)
    booking_id, session_id = await _invited(teacher, payer)
    entry = await _roster_entry(api, teacher, session_id, booking_id)
    assert entry["actions"]["remind"] is True
    assert "remind" in entry["allowed"]
    assert (entry["remindConfirm"] or "").startswith("Remind Ned to answer the invite for Ned New on ")
    assert (entry["remindConfirm"] or "").endswith("?")
    coach = await on_the_phone(teacher)
    first = await api.post("/v1/coach/money/reminders", headers=_new(coach), json={"bookingId": booking_id})
    assert first.status_code == 200, first.text[:300]
    assert first.json()["nextAllowedAt"] is None
    lines = await _lines(teacher, payer)
    kinds = sorted((aud, kind) for aud, _, kind in lines)
    assert ("coach", "invite_reminder") in kinds
    assert ("others", "invite_reminder") in kinds
    bodies = " ".join(body for _, body, kind in lines if kind == "invite_reminder")
    assert "Remy is waiting for your answer" in bodies
    assert "Answer by" in bodies
    assert "You reminded Ned" in bodies
    notes = await db.db.query(
        "SELECT kind, link FROM notifications WHERE user_id = $1 AND kind = 'booking.invited' AND dedupe_key LIKE 'invite-reminder:%'",
        [payer["userId"]],
    )
    assert len(notes) == 1
    assert notes[0]["link"].startswith(f"/b/{booking_id}")
    entry = await _roster_entry(api, teacher, session_id, booking_id)
    assert entry["actions"]["remind"] is False
    assert "remind" not in entry["allowed"]
    assert entry["remindConfirm"] is None
    again = await api.post("/v1/coach/money/reminders", headers=_new(coach), json={"bookingId": booking_id})
    assert refusal(again) == (409, "conflict", "already_reminded")
    assert again.json()["error"]["message"] == "You already reminded Ned today."
    other_device = await api.post("/v1/coach/money/reminders", headers=_new(coach), json={"bookingId": booking_id})
    assert refusal(other_device)[2] == "already_reminded"
    assert await _lines(teacher, payer) == lines


async def test_invite_remind_accepted_between(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Accy Pete")
    payer = await world.player("Bea Booked")
    await _client(teacher, payer)
    booking_id, _ = await _invited(teacher, payer, "Accy Class")
    mine = await on_the_phone(payer)
    accepted = await api.post(f"/v1/bookings/{booking_id}/accept-invite", headers=_new(mine), json={"method": "venmo"})
    assert accepted.status_code == 200, accepted.text[:300]
    coach = await on_the_phone(teacher)
    reminded = await api.post("/v1/coach/money/reminders", headers=_new(coach), json={"bookingId": booking_id})
    assert reminded.status_code == 200, reminded.text[:300]
    kinds = sorted(kind for _, _, kind in await _lines(teacher, payer))
    assert "invite_reminder" not in kinds
    assert "payment_remind" in kinds


async def test_invite_remind_taken_back(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Taky Back")
    payer = await world.player("Willa Gone")
    await _client(teacher, payer)
    booking_id, _ = await _invited(teacher, payer, "Taky Class")
    coach = await on_the_phone(teacher)
    taken = await api.post(f"/v1/bookings/{booking_id}/cancel", headers=_new(coach), json={})
    assert taken.status_code == 200, taken.text[:300]
    reminded = await api.post("/v1/coach/money/reminders", headers=_new(coach), json={"bookingId": booking_id})
    assert refusal(reminded)[0] == 409


async def test_invite_remind_expired(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Expy Red")
    payer = await world.player("Lara Late")
    await _client(teacher, payer)
    booking_id, session_id = await _invited(teacher, payer, "Expy Class")
    await db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '1 hour' WHERE id = $1", [booking_id])
    coach = await on_the_phone(teacher)
    reminded = await api.post("/v1/coach/money/reminders", headers=_new(coach), json={"bookingId": booking_id})
    assert refusal(reminded) == (409, "conflict", "offer_expired")
    seen = await api.get(f"/v1/coach/sessions/{session_id}/roster", headers=await on_the_phone(teacher))
    assert seen.status_code == 200, seen.text[:200]
    assert all(e["bookingId"] != booking_id for e in seen.json()["items"])
