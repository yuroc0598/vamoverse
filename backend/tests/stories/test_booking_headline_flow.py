from __future__ import annotations

import re
from uuid import uuid4

import httpx

from tests import world
from tests.api.people import on_the_phone
from tests.stories import money as _money
from tests.stories import people as _people


async def test_headline_follows_payment_to_cancel(api: httpx.AsyncClient) -> None:
    teacher = await _money.coach(api, card=True)
    group = await world.lesson(
        teacher, title="Clinic", capacity=2, priceCents=4000, methods=["card"], cardTiming="at_booking", startDate=world.in_days(2), startTime="18:00"
    )
    session = await _people.session_id(group["offering"]["id"])
    maya = await world.player("Maya Chen")
    mine = await on_the_phone(maya)
    made = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session, "method": "card"})
    assert made.status_code == 201, made.text[:300]
    booking_id = made.json()["booking"]["id"]
    held = (await api.get(f"/v1/bookings/{booking_id}", headers=mine)).json()["headline"]
    assert (held["tone"], held["title"]) == ("wait", "Finish paying to confirm")
    assert re.match(r"^Your spot is held until \w{3}, \w{3} \d+, \d+:\d{2} [AP]M\.$", held["body"])
    await _people.pay_checkout(api, made.json()["checkoutUrl"])
    assert (await api.get(f"/v1/bookings/{booking_id}", headers=mine)).json()["headline"] == {"tone": "good", "title": "You’re booked", "body": None}
    assert (await api.post(f"/v1/bookings/{booking_id}/cancel", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})).status_code == 200
    assert (await api.get(f"/v1/bookings/{booking_id}", headers=mine)).json()["headline"] == {
        "tone": "bad",
        "title": "Cancelled",
        "body": "$41.51 went back to your card ($40 + $1.51 card fee).",
    }
