from __future__ import annotations

from uuid import uuid4

import httpx

from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import money as _money
from tests.stories import people as _people


async def test_series_group_chat_keeps_only_confirmed(api: httpx.AsyncClient) -> None:
    teacher = await _money.coach(api, card=True)
    team = await on_the_phone(teacher)
    group = await world.lesson(teacher, title="Paid Series", capacity=4, priceCents=3000, methods=["card"], cardTiming="at_booking")
    session = await _people.session_id(group["offering"]["id"])
    payer = await world.player("Payer Kim")
    holder = await world.player("Holder Kim")
    paid = await api.post(
        "/v1/bookings", headers={**(await on_the_phone(payer)), "Idempotency-Key": uuid4().hex}, json={"sessionId": session, "method": "card"}
    )
    await _people.pay_checkout(api, paid.json()["checkoutUrl"])
    held = await api.post(
        "/v1/bookings", headers={**(await on_the_phone(holder)), "Idempotency-Key": uuid4().hex}, json={"sessionId": session, "method": "card"}
    )
    assert held.status_code == 201, held.text[:300]
    start = await api.post("/v1/threads", headers=team, json={"offeringId": group["offering"]["id"]})
    assert start.status_code in (200, 201), start.text[:200]
    thread_id = start.json()["threadId"]
    assert refusal(await api.get(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(holder)))[1] == "not_found"
    assert (await api.get(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(payer))).status_code == 200
    assert (
        await api.post(f"/v1/bookings/{paid.json()['booking']['id']}/cancel", headers={**(await on_the_phone(payer)), "Idempotency-Key": uuid4().hex}, json={})
    ).status_code == 200
    assert refusal(await api.get(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(payer)))[1] == "not_found"
