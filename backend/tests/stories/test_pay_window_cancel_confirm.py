from __future__ import annotations

from uuid import uuid4

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import money as _money
from tests.stories import people as _people


async def _card_series(api: httpx.AsyncClient) -> tuple[dict, dict, str, str]:
    teacher = await _money.coach(api, card=True)
    coach = await on_the_phone(teacher)
    group = await world.lesson(
        teacher,
        kind="private",
        title="Private lesson",
        capacity=1,
        audience="all",
        priceCents=9000,
        methods=["card", "cash"],
        cardTiming="at_booking",
        startDate=world.in_days(2),
        startTime="19:00",
    )
    session = await _people.session_id(group["offering"]["id"])
    dave = await world.player("Dave Kim")
    leo = await world.junior(dave, "Leo Kim", 2016)
    await _db.db.query("UPDATE players SET ntrp = 3.0 WHERE id = $1", [leo["id"]])
    mine = await on_the_phone(dave)
    made = await api.post(
        "/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session, "playerIds": [leo["id"]], "method": "cash"}
    )
    assert made.status_code == 201, made.text[:300]
    return coach, mine, session, made.json()["bookings"][0]["id"]


async def test_cancel_confirm_names_payer_not_kid(api: httpx.AsyncClient) -> None:
    coach, _mine, session, booking_id = await _card_series(api)
    await _db.db.query("UPDATE bookings SET pay_method = 'card', card_timing = 'at_booking', payment_status = 'paid' WHERE id = $1", [booking_id])
    assert await _db.db.query("SELECT id FROM payments WHERE booking_id = $1", [booking_id]) == []
    view = await api.get(f"/v1/coach/sessions/{session}", headers=coach)
    assert view.status_code == 200, view.text[:200]
    confirm = view.json()["cancelConfirm"]
    assert confirm.startswith("Cancel Private lesson on ") and " Dave Kim gets $90 back on their card. Dave Kim will be told." in confirm
    assert "Leo Kim gets" not in confirm


async def test_cancel_confirm_with_real_card_payment_includes_fee(api: httpx.AsyncClient) -> None:
    coach, mine, session, booking_id = await _card_series(api)
    link = await api.post(f"/v1/bookings/{booking_id}/pay-balance", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})
    assert link.status_code == 200, link.text[:300]
    await _people.pay_checkout(api, link.json()["checkoutUrl"])
    [payment] = await _db.db.query("SELECT amount_cents, processing_fee_cents FROM payments WHERE booking_id = $1", [booking_id])
    assert (payment["amount_cents"], payment["processing_fee_cents"]) == (9000, 300)
    view = await api.get(f"/v1/coach/sessions/{session}", headers=coach)
    assert "Dave Kim gets $93 back on their card." in view.json()["cancelConfirm"]
    assert "Leo Kim gets" not in view.json()["cancelConfirm"]
