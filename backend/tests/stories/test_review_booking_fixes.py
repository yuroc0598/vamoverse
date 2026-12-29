from __future__ import annotations

from uuid import uuid4

import httpx

from app.core import db as _db
from app.domains.students.service.my_coaches import join_coach
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import money as _money
from tests.stories import people as _people


async def _paid_after_session(api: httpx.AsyncClient) -> tuple[dict, dict, dict, str, str]:
    teacher = await _money.coach(api, card=True)
    group = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["card"], cardTiming="after_session")
    session = await _people.session_id(group["offering"]["id"])
    maya = await world.player("Maya Chen")
    mine = await on_the_phone(maya)
    made = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session, "method": "card"})
    assert made.status_code == 201, made.text[:300]
    bid = made.json()["booking"]["id"]
    await _people.pay_booking(api, bid, mine)
    return teacher, await on_the_phone(teacher), maya, session, bid


async def test_no_show_card_fee_owed_directly(api: httpx.AsyncClient) -> None:
    _teacher, team, maya, session, bid = await _paid_after_session(api)
    await _db.db.query("UPDATE bookings SET no_show_fee_pct = 50 WHERE id = $1", [bid])
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session])
    marked = await api.put(f"/v1/coach/bookings/{bid}/attendance", headers={**team, "Idempotency-Key": uuid4().hex}, json={"outcome": "no_show"})
    assert marked.status_code == 200, marked.text[:300]
    [note] = await _db.db.query("SELECT body FROM notifications WHERE user_id = $1 AND kind = 'booking.no_show' ORDER BY created_at", [maya["userId"]])
    assert "No-show fee: $45. Pay Alex." in note["body"]
    roster = await api.get(f"/v1/coach/sessions/{session}/roster", headers=team)
    assert roster.status_code == 200, roster.text[:300]
    assert roster.json()["items"][0]["noShowConfirm"] is None


async def test_mark_paid_and_waive_refuse_cancelled_booking(api: httpx.AsyncClient) -> None:
    teacher, team = await _people.coach("Coach Bo")
    group = await world.lesson(teacher, priceCents=3000, methods=["cash"], capacity=4)
    session = await _people.session_id(group["offering"]["id"])
    maya = await world.player("Maya Chen")
    mine = await on_the_phone(maya)
    made = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session, "method": "cash"})
    assert made.status_code == 201, made.text[:300]
    bid = made.json()["booking"]["id"]
    await _db.db.query("UPDATE bookings SET status = 'cancelled' WHERE id = $1", [bid])
    assert refusal(await api.post(f"/v1/coach/bookings/{bid}/mark-paid", headers={**team, "Idempotency-Key": uuid4().hex}, json={}))[2] == "nothing_owed"
    assert refusal(await api.post(f"/v1/coach/bookings/{bid}/waive-fee", headers={**team, "Idempotency-Key": uuid4().hex}, json={}))[2] == "nothing_owed"


async def test_coach_cannot_cancel_after_start(api: httpx.AsyncClient) -> None:
    teacher, team = await _people.coach("Coach Alex")
    group = await world.lesson(teacher, priceCents=0, methods=[], capacity=4)
    session = await _people.session_id(group["offering"]["id"])
    maya = await world.player("Maya Chen")
    mine = await on_the_phone(maya)
    made = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session})
    assert made.status_code == 201, made.text[:300]
    bid = made.json()["booking"]["id"]
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '1 minute', ends_at = now() + interval '59 minutes' WHERE id = $1", [session])
    assert refusal(await api.post(f"/v1/bookings/{bid}/cancel", headers={**team, "Idempotency-Key": uuid4().hex}, json={}))[2] == "session_started"


async def test_coach_add_to_paid_session_needs_confirm(api: httpx.AsyncClient) -> None:
    teacher = await _money.coach(api, card=True)
    team = await on_the_phone(teacher)
    group = await world.lesson(
        teacher, kind="private", capacity=1, priceCents=90000, methods=["card"], cardTiming="after_session", repeatWeekdays=[0, 1, 2, 3, 4, 5, 6]
    )
    sessions = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at", [group["offering"]["id"]])
    victim = await world.player("Victim User")
    await _db.db.query(
        "INSERT INTO payment_methods (id, user_id, processor, brand, last4, is_default) VALUES ('pm_dev_x4242', $1, 'dev', 'visa', '4242', true)",
        [victim["userId"]],
    )
    [player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1", [victim["userId"]])
    denied = await api.post(
        f"/v1/coach/sessions/{sessions[0]['id']}/invites", headers={**team, "Idempotency-Key": uuid4().hex}, json={"playerId": player["id"]}
    )
    assert denied.status_code == 404, denied.text[:300]
    intro = await world.lesson(teacher, startTime="06:00")
    intro_session = await _people.session_id(intro["offering"]["id"])
    assert (
        await api.post("/v1/bookings", headers={**(await on_the_phone(victim)), "Idempotency-Key": uuid4().hex}, json={"sessionId": intro_session})
    ).status_code == 201
    [prow] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    await join_coach(victim, prow["code"], player["id"])
    added = await api.post(f"/v1/coach/sessions/{sessions[0]['id']}/invites", headers={**team, "Idempotency-Key": uuid4().hex}, json={"playerId": player["id"]})
    assert added.status_code == 201, added.text[:300]
    bid = added.json()["bookingId"]
    [st] = await _db.db.query("SELECT status, payment_status AS ps FROM bookings WHERE id = $1", [bid])
    assert (st["status"], st["ps"]) == ("invited", "due")
    await _db.db.query(
        "UPDATE sessions SET starts_at = now() - interval '1 minute', ends_at = now() + interval '59 minutes' WHERE id = $1", [sessions[0]["id"]]
    )
    assert (
        refusal(await api.put(f"/v1/coach/bookings/{bid}/attendance", headers={**team, "Idempotency-Key": uuid4().hex}, json={"outcome": "attended"}))[1]
        == "conflict"
    )
    assert await _db.db.query("SELECT 1 FROM payments") == []
