from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any
from uuid import uuid4

import httpx

from app.core import clock, db
from app.domains.bookings.service.settling import charge_day_before
from tests import world
from tests.api.people import on_the_phone


async def _coach(name: str = "Tim Teacher", window: int = 24, fee: int = 0) -> Any:
    teacher = await world.coach(name)
    stripe = "acct_test_w1_" + "".join(ch for ch in name.lower().replace(" ", "") if ch.isalnum())
    await db.db.query(
        "UPDATE providers SET stripe_account_id = $2, charges_enabled = true, venmo_handle = 'coach', zelle_contact = 'coach@example.com', "
        "cancel_window_hours = $3, late_cancel_fee_pct = $4 WHERE id = $1",
        [teacher["providerId"], stripe, window, fee],
    )
    return teacher


async def _saved_card(payer: Any, tag: str) -> None:
    await db.db.query(
        "INSERT INTO payment_methods (id, user_id, processor, brand, last4, is_default) VALUES ($1, $2, 'dev', 'visa', '4242', true)",
        [f"pm_ct_{tag}", payer["userId"]],
    )


async def _day_before_class(teacher: Any, **changes: Any) -> Any:
    base = {"priceCents": 9300, "methods": ["card"], "cardTiming": "day_before", "capacity": 8}
    base.update(changes)
    return await world.lesson(teacher, **base)


async def _session(offering_id: str) -> dict[str, Any]:
    [row] = await db.db.query("SELECT id, starts_at FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    return row


async def _book_with_card(payer: Any, session_id: str) -> str:
    made = await world.booked(payer, session_id, method="card")
    return made["booking"]["id"]


async def _payments(booking_id: str) -> list[Any]:
    return await db.db.query("SELECT id, status, purpose, amount_cents FROM payments WHERE booking_id = $1 ORDER BY created_at, id", [booking_id])


async def test_free_time_is_charged_when_free_cancelling_ends(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Free Fiona")
    assert teacher["providerId"] is not None
    await db.db.query(
        "UPDATE providers SET stripe_account_id = 'acct_test_w1_free', charges_enabled = true, cancel_window_hours = 24, late_cancel_fee_pct = 0 WHERE id = $1",
        [teacher["providerId"]],
    )
    coach = await on_the_phone(teacher)
    person = await world.player("Slot Sam")
    player = await on_the_phone(person)
    await _saved_card(person, "slot")
    court = (await api.post("/v1/coach/courts", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"name": "Center"})).json()
    await api.patch("/v1/coach/settings", headers=coach, json={"privateMinutes": 60, "ratePrivateCents": 9300})
    week = [{"weekday": day, "startTime": "08:00", "endTime": "20:00", "courtId": court["id"]} for day in range(7)]
    assert (await api.put("/v1/coach/hours", headers=coach, json={"hours": week})).status_code == 200
    [found] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    times = (await api.get(f"/v1/coaches/{found['slug']}/open-times", headers=player, params={"role": "private", "days": 3})).json()
    horizon = clock.business_now() + timedelta(hours=25)
    slot = next(slot for day in times["days"] for slot in day["slots"] if datetime.fromisoformat(slot["startsAt"]) > horizon)
    quote = (await api.post("/v1/open-times/quote", headers=player, json={"slotToken": slot["slotToken"]})).json()
    [card_option] = [o for o in quote["payOptions"] if o["method"] == "card"]
    assert card_option["cardTiming"] == "day_before"
    assert (quote["cancelWindowHours"], quote["lateCancelFeePct"]) == (24, 0)
    starts = datetime.fromisoformat(slot["startsAt"])
    assert datetime.fromisoformat(quote["chargeAt"].replace("Z", "+00:00")) == starts - timedelta(hours=24)
    booked = await api.post("/v1/open-times/book", headers={**player, "Idempotency-Key": uuid4().hex}, json={"slotToken": slot["slotToken"], "method": "card"})
    assert booked.status_code == 201, booked.text[:300]
    booking_id = booked.json()["booking"]["id"]
    [row] = await db.db.query("SELECT status, payment_status, card_timing FROM bookings WHERE id = $1", [booking_id])
    assert (row["status"], row["payment_status"], row["card_timing"]) == ("confirmed", "due", "day_before")
    clock.pin(starts - timedelta(hours=24) + timedelta(minutes=1))
    try:
        await charge_day_before(db.db, [booking_id])
        [payment] = await _payments(booking_id)
        assert payment["status"] == "pending"
    finally:
        clock.pin(None)


async def test_planned_charge_shows_the_moment(api: httpx.AsyncClient) -> None:
    teacher = await _coach("Plan Pam")
    group = await _day_before_class(teacher)
    session = await _session(group["offering"]["id"])
    payer = await world.player("Plan Pete")
    await _saved_card(payer, "plan")
    booking_id = await _book_with_card(payer, session["id"])
    mine = await on_the_phone(payer)
    detail = (await api.get(f"/v1/bookings/{booking_id}", headers=mine)).json()
    planned = detail["plannedCharge"]
    assert (planned["amountCents"], planned["totalCents"]) == (9300, 9300 + planned["processingFeeCents"])
    assert planned["chargeAt"] is not None
