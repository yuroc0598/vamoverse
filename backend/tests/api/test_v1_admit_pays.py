from __future__ import annotations

from uuid import uuid4

import httpx

from app.core import db
from app.domains.bookings.service import request_versions as versions
from tests import world
from tests.api.people import on_the_phone


async def _coach() -> dict:
    teacher = await world.coach("Admit Al")
    await db.db.query(
        "UPDATE providers SET venmo_handle = 'coach', zelle_contact = 'z@x.co', safety_status = 'verified',"
        " stripe_account_id = 'acct_test', charges_enabled = true WHERE id = $1",
        [teacher["providerId"]],
    )
    return teacher


async def _class(teacher: dict, **changes) -> dict:
    wish = {"kind": "group", "capacity": 1, "priceCents": 4000, "methods": ["card", "venmo", "zelle", "cash"], "audience": "all", **changes}
    group = await world.lesson(teacher, **wish)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    return session


async def _join(api: httpx.AsyncClient, session: dict, waiter: dict, method: str | None) -> str:
    await world.booked(await world.player(f"Ted {uuid4().hex[:6]}"), session["id"], method="venmo")
    mine = await on_the_phone(waiter)
    body = {"sessionId": session["id"], "waitlistPlayerIds": [waiter["playerId"]]}
    if method is not None:
        body["method"] = method
    joined = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json=body)
    assert joined.status_code == 201, joined.text[:300]
    return joined.json()["waitlisted"][0]["id"]


async def _admit(api: httpx.AsyncClient, teacher: dict, session: dict, booking_id: str, versioned: bool = False) -> None:
    await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE session_id = $1 AND status = 'confirmed'", [session["id"]])
    coach = await on_the_phone(teacher)
    body = {"version": versions.mint_roster_version(session["id"], 0, 1)} if versioned else {}
    admitted = await api.post(f"/v1/coach/bookings/{booking_id}/admit", headers={**coach, "Idempotency-Key": uuid4().hex}, json=body)
    assert admitted.status_code == 200, admitted.text[:300]


async def _choice(booking_id: str) -> tuple:
    [row] = await db.db.query("SELECT status, payment_status, pay_method, card_timing FROM bookings WHERE id = $1", [booking_id])
    return (row["status"], row["payment_status"], row["pay_method"], row["card_timing"])


async def _checkout_total(booking_id: str) -> int:
    [row] = await db.db.query(
        "SELECT amount_cents + COALESCE(processing_fee_cents, 0) AS total FROM payments WHERE booking_id = $1 ORDER BY created_at DESC LIMIT 1", [booking_id]
    )
    return row["total"]


async def test_admit_card_forgets_then_pays_by_card(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    session = await _class(teacher)
    payer = await world.player("Card 👍")
    booking_id = await _join(api, session, payer, "card")
    assert (await _choice(booking_id))[2:] == ("card", "at_booking")
    await _admit(api, teacher, session, booking_id)
    assert await _choice(booking_id) == ("confirmed", "due", None, None)
    mine = await on_the_phone(payer)
    link = await api.post(f"/v1/bookings/{booking_id}/pay-balance", headers={**mine, "Idempotency-Key": uuid4().hex})
    assert link.status_code == 200, link.text[:300]
    assert link.json()["checkoutUrl"]
    assert await _checkout_total(booking_id) == 4151
    again = await api.post(f"/v1/bookings/{booking_id}/pay-balance", headers={**mine, "Idempotency-Key": uuid4().hex})
    assert again.json()["checkoutUrl"] == link.json()["checkoutUrl"]
    [n] = await db.db.query("SELECT count(*) AS n FROM payments WHERE booking_id = $1 AND status = 'pending'", [booking_id])
    assert n["n"] == 1


async def test_admit_card_then_pays_venmo(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    session = await _class(teacher)
    payer = await world.player("Switch Sam")
    booking_id = await _join(api, session, payer, "card")
    await _admit(api, teacher, session, booking_id, versioned=True)
    assert await _choice(booking_id) == ("confirmed", "due", None, None)
    mine = await on_the_phone(payer)
    changed = await api.put(f"/v1/bookings/{booking_id}/pay-method", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    assert changed.status_code == 200, changed.text[:300]
    sent = await api.post(f"/v1/bookings/{booking_id}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:300]


async def test_admit_keeps_direct_ways(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    for i, method in enumerate(("venmo", "zelle", "cash")):
        session = await _class(teacher, startTime=f"{18 + i}:00")
        payer = await world.player(f"Direct {method}")
        booking_id = await _join(api, session, payer, method)
        await _admit(api, teacher, session, booking_id)
        status, payment, kept, _ = await _choice(booking_id)
        assert (status, payment, kept) == ("confirmed", "due", method)
        if method in ("venmo", "zelle"):
            mine = await on_the_phone(payer)
            sent = await api.post(f"/v1/bookings/{booking_id}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": method})
            assert sent.status_code == 200, sent.text[:300]


async def test_admit_unset_picks_card(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    session = await _class(teacher)
    payer = await world.player("Unset Uma")
    booking_id = await _join(api, session, payer, None)
    await _admit(api, teacher, session, booking_id)
    assert await _choice(booking_id) == ("confirmed", "due", None, None)
    link = await api.post(f"/v1/bookings/{booking_id}/pay-balance", headers={**await on_the_phone(payer), "Idempotency-Key": uuid4().hex})
    assert link.status_code == 200, link.text[:200]
    assert await _checkout_total(booking_id) == 4151


async def test_admit_child_card_forgets(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    session = await _class(teacher)
    mom = await world.player("Admit Mom")
    kid = await world.junior(mom, "Kid Kyle", 2016)
    booking_id = await _join(api, session, {**mom, "playerId": kid["id"]}, "card")
    await _admit(api, teacher, session, booking_id)
    assert await _choice(booking_id) == ("confirmed", "due", None, None)
    link = await api.post(f"/v1/bookings/{booking_id}/pay-balance", headers={**await on_the_phone(mom), "Idempotency-Key": uuid4().hex})
    assert link.status_code == 200, link.text[:200]


async def test_admit_weekly_date_card_forgets(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    session = await _class(teacher, startDate=world.in_days(2), repeatWeekdays=[world.weekday_in(2)], end_date=world.in_days(9))
    payer = await world.player("Weekly Walt")
    booking_id = await _join(api, session, payer, "card")
    await _admit(api, teacher, session, booking_id)
    assert await _choice(booking_id) == ("confirmed", "due", None, None)
    link = await api.post(f"/v1/bookings/{booking_id}/pay-balance", headers={**await on_the_phone(payer), "Idempotency-Key": uuid4().hex})
    assert link.status_code == 200, link.text[:200]
