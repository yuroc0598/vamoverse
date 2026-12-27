from datetime import UTC, datetime, timedelta
from uuid import uuid4

import httpx

from app.core import clock, db
from app.domains.bookings.service.settling import charge_day_before
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed

EDGE = datetime(2026, 12, 2, 23, 0, 0, tzinfo=UTC)


async def _coach(tag: str = "edge") -> dict:
    teacher = await world.coach()
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true,"
        f" stripe_account_id = 'acct_{tag}_' || substring(md5(random()::text) from 1 for 8), cancel_window_hours = 24,"
        " late_cancel_fee_pct = 100, private_minutes = 60, rate_private_cents = 9000 WHERE id = $1",
        [teacher["providerId"]],
    )
    return teacher


async def _session(teacher: dict, **wish) -> str:
    lesson = await world.lesson(
        teacher, kind="private", capacity=1, priceCents=9000, methods=["card", "cash"], cardTiming="day_before", audience="adults", **wish
    )
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    await db.db.query("UPDATE sessions SET starts_at = $1, ends_at = $2 WHERE id = $3", [EDGE + timedelta(hours=24), EDGE + timedelta(hours=25), session["id"]])
    return session["id"]


async def _booked_cash(parent: dict, session_id: str) -> str:
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    clock.pin(EDGE - timedelta(hours=1))
    try:
        made = await world.booked(parent, session_id, playerIds=[me["id"]], method="cash")
    finally:
        clock.pin(None)
    return made["booking"]["id"]


async def _late_fee(api: httpx.AsyncClient, mine: dict[str, str], booking_id: str, at: datetime) -> int:
    clock.pin(at)
    try:
        detail = await api.get(f"/v1/bookings/{booking_id}", headers=mine)
        assert detail.status_code == 200, detail.text[:200]
        return detail.json()["cancelQuote"]["players"][0]["money"]["lateFeeCents"]
    finally:
        clock.pin(None)


async def test_question_free_before_and_at_cutoff(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    parent = await world.player("Pam Edge")
    booking_id = await _booked_cash(parent, await _session(teacher))
    mine = await on_the_phone(parent)
    assert await _late_fee(api, mine, booking_id, EDGE - timedelta(milliseconds=1)) == 0
    assert await _late_fee(api, mine, booking_id, EDGE) == 0
    assert await _late_fee(api, mine, booking_id, EDGE + timedelta(milliseconds=1)) == 9000


async def test_cancel_at_cutoff_is_free(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    parent = await world.player("Pam Cancel")
    session_id = await _session(teacher)
    booking_id = await _booked_cash(parent, session_id)
    mine = await on_the_phone(parent)
    clock.pin(EDGE)
    try:
        done = await api.post(f"/v1/bookings/{booking_id}/cancel", headers=keyed(mine), json={})
        assert done.status_code == 200, done.text[:300]
    finally:
        clock.pin(None)
    [b] = await db.db.query("SELECT status, balance_due_cents FROM bookings WHERE id = $1", [booking_id])
    assert b["status"] == "cancelled" and (b["balance_due_cents"] or 0) == 0


async def test_cancel_just_after_cutoff_is_late(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    parent = await world.player("Pam Late")
    booking_id = await _booked_cash(parent, await _session(teacher))
    mine = await on_the_phone(parent)
    clock.pin(EDGE + timedelta(milliseconds=1))
    try:
        done = await api.post(f"/v1/bookings/{booking_id}/cancel", headers=keyed(mine), json={})
        assert done.status_code == 200, done.text[:300]
    finally:
        clock.pin(None)
    [b] = await db.db.query("SELECT status, balance_due_cents FROM bookings WHERE id = $1", [booking_id])
    assert (b["status"], b["balance_due_cents"]) == ("late_cancelled", 9000)


async def test_move_ask_allowed_at_cutoff(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    parent = await world.player("Pam Move")
    booking_id = await _booked_cash(parent, await _session(teacher))
    mine = await on_the_phone(parent)
    clock.pin(EDGE)
    try:
        targets = await api.get(f"/v1/bookings/{booking_id}/move-targets", headers=mine)
        assert targets.status_code == 200, targets.text[:300]
        assert targets.json()["allowed"] is True
    finally:
        clock.pin(None)
    clock.pin(EDGE + timedelta(milliseconds=1))
    try:
        targets = await api.get(f"/v1/bookings/{booking_id}/move-targets", headers=mine)
        assert targets.status_code == 200, targets.text[:300]
        assert targets.json()["allowed"] is False
    finally:
        clock.pin(None)


async def test_card_charges_once_after_cutoff(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    parent = await world.player("Pam Card")
    await db.db.query(
        "INSERT INTO payment_methods (id, user_id, processor, is_default) VALUES ($1, $2, 'dev', true)", [f"pm_{uuid4().hex[:16]}", parent["userId"]]
    )
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    session_id = await _session(teacher)
    clock.pin(EDGE - timedelta(hours=1))
    try:
        made = await world.booked(parent, session_id, playerIds=[me["id"]], method="card")
    finally:
        clock.pin(None)
    booking_id = made["booking"]["id"]

    async def _payments() -> list[dict]:
        return await db.db.query("SELECT amount_cents, processing_fee_cents FROM payments WHERE booking_id = $1 AND purpose = 'booking'", [booking_id])

    for at in (EDGE - timedelta(milliseconds=1), EDGE):
        clock.pin(at)
        try:
            await charge_day_before(db.db, [booking_id])
        finally:
            clock.pin(None)
        assert await _payments() == [], at
    clock.pin(EDGE + timedelta(minutes=1))
    try:
        await charge_day_before(db.db, [booking_id])
        await charge_day_before(db.db, [booking_id])
    finally:
        clock.pin(None)
    [payment] = await _payments()
    assert payment["amount_cents"] + payment["processing_fee_cents"] == 9300


async def test_cancelled_first_charges_nothing(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    parent = await world.player("Pam Gone")
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    session_id = await _session(teacher)
    clock.pin(EDGE - timedelta(hours=1))
    try:
        made = await world.booked(parent, session_id, playerIds=[me["id"]], method="card")
    finally:
        clock.pin(None)
    booking_id = made["booking"]["id"]
    mine = await on_the_phone(parent)
    clock.pin(EDGE)
    try:
        done = await api.post(f"/v1/bookings/{booking_id}/cancel", headers=keyed(mine), json={})
        assert done.status_code == 200, done.text[:300]
    finally:
        clock.pin(None)
    clock.pin(EDGE + timedelta(hours=1))
    try:
        await charge_day_before(db.db, [booking_id])
    finally:
        clock.pin(None)
    assert await db.db.query("SELECT id FROM payments WHERE booking_id = $1 AND purpose = 'booking'", [booking_id]) == []


async def test_exceptions_stay_free_after_cutoff(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    await db.db.query("UPDATE providers SET late_cancel_fee_pct = 0 WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Pam Free")
    booking_id = await _booked_cash(parent, await _session(teacher))
    mine = await on_the_phone(parent)
    assert await _late_fee(api, mine, booking_id, EDGE + timedelta(hours=1)) == 0
    moved_teacher = await _coach()
    await db.db.query("UPDATE providers SET late_cancel_fee_pct = 100 WHERE id = $1", [moved_teacher["providerId"]])
    moved_parent = await world.player("Pam Moved")
    moved_id = await _booked_cash(moved_parent, await _session(moved_teacher))
    await db.db.query("UPDATE bookings SET moved_by_coach = true WHERE id = $1", [moved_id])
    moved_mine = await on_the_phone(moved_parent)
    assert await _late_fee(api, moved_mine, moved_id, EDGE + timedelta(hours=1)) == 0


async def test_booking_at_cutoff_stays_day_before(api: httpx.AsyncClient) -> None:
    async def _purpose(at: datetime) -> str:
        teacher = await _coach("alloc")
        lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["card"], cardTiming="day_before", audience="adults")
        [s] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
        await db.db.query("UPDATE sessions SET starts_at = $1, ends_at = $2 WHERE id = $3", [EDGE + timedelta(hours=24), EDGE + timedelta(hours=25), s["id"]])
        parent = await world.player("Pam Alloc")
        [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
        clock.pin(at)
        try:
            made = await world.booked(parent, s["id"], playerIds=[me["id"]], method="card")
        finally:
            clock.pin(None)
        [row] = await db.db.query("SELECT purpose FROM payments WHERE booking_id = $1", [made["booking"]["id"]])
        return row["purpose"]

    assert await _purpose(EDGE) == "card_setup"
    assert await _purpose(EDGE + timedelta(milliseconds=1)) == "booking"


async def test_move_charge_at_cutoff(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    parent = await world.player("Pam Charge")
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    session_id = await _session(teacher)
    clock.pin(EDGE - timedelta(hours=1))
    try:
        made = await world.booked(parent, session_id, playerIds=[me["id"]], method="card")
    finally:
        clock.pin(None)
    await db.db.query("UPDATE bookings SET status = 'confirmed' WHERE id = $1", [made["booking"]["id"]])
    mine = await on_the_phone(parent)

    async def _charge_at(at: datetime) -> str | None:
        clock.pin(at)
        try:
            targets = await api.get(f"/v1/bookings/{made['booking']['id']}/move-targets", headers=mine)
            assert targets.status_code == 200, targets.text[:300]
            return targets.json()["current"]["chargeAt"]
        finally:
            clock.pin(None)

    assert await _charge_at(EDGE) == "2026-12-02T23:00:00.000Z"
    assert await _charge_at(EDGE + timedelta(milliseconds=1)) is None


def test_stopped_deadline_free_at_stop() -> None:
    from app.domains.payments.service.quote_lines import stopped_lines

    old = {"id": "m1", "price": 9000, "back": 0, "freeUntil": "2026-12-03T00:00:00.000Z", "days": [], "windowHours": 24, "feePct": 100}
    new = {"id": "m1", "price": 9000, "back": 0, "freeUntil": "2026-12-02T23:00:00.000Z", "days": [], "windowHours": 24, "feePct": 100}
    stored = {"detail": {"kind": "booking", "members": [old]}}
    live = {"detail": {"kind": "booking", "members": [new]}}
    stop = 1796252400000
    assert all("Free cancelling ended" not in line for line in stopped_lines("booking", stored, live, "America/Los_Angeles", "Alex Rivera", None, stop))
    assert any(
        line.startswith("Free cancelling ended") for line in stopped_lines("booking", stored, live, "America/Los_Angeles", "Alex Rivera", None, stop + 1)
    )


async def test_camp_free_until_boundary(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Pam Camp")
    kid = await world.junior(parent, "Kid Camp", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [kid["id"]])
    made = await world.camp(teacher, audience="all")
    event_id = made["event"]["id"]
    first = datetime(2026, 12, 9, 17, 0, 0, tzinfo=UTC)
    await db.db.query(
        "DELETE FROM event_days WHERE event_id = $1 AND id NOT IN (SELECT id FROM event_days WHERE event_id = $1 ORDER BY date LIMIT 1)", [event_id]
    )
    await db.db.query(
        "UPDATE event_days SET date = '2026-12-09', starts_at = $1, ends_at = $2 WHERE event_id = $3", [first, first + timedelta(hours=3), event_id]
    )
    free_until = first - timedelta(days=7)
    clock.pin(free_until - timedelta(hours=1))
    try:
        await world.registered(parent, made, playerId=kid["id"])
    finally:
        clock.pin(None)
    mine = await on_the_phone(parent)

    async def _because(at: datetime) -> str | None:
        clock.pin(at)
        try:
            seen = await api.post("/v1/registrations/cancel-preview", headers=keyed(mine), json={"eventId": event_id, "playerIds": [kid["id"]]})
            assert seen.status_code == 200, seen.text[:300]
            return seen.json()["players"][0]["money"]["freeBecause"]
        finally:
            clock.pin(None)

    assert await _because(free_until) == "rule"
    assert await _because(free_until + timedelta(milliseconds=1)) is None
