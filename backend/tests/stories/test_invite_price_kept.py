from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


async def _coach(late_pct: int = 50) -> dict:
    teacher = await world.coach()
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', stripe_account_id = 'acct_ip_' || substring(md5(random()::text) from 1 for 8),"
        " charges_enabled = true, venmo_handle = 'coachv', cancel_window_hours = 24, late_cancel_fee_pct = $2 WHERE id = $1",
        [teacher["providerId"], late_pct],
    )
    return teacher


async def _junior(person: dict, name: str, year: int) -> dict:
    kid = await world.junior(person, name, year)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [kid["id"]])
    return kid


async def _invite(api: httpx.AsyncClient, coach: dict, mine: dict, session_id: str, player_id: str) -> str:
    inv = await api.post(f"/v1/coach/sessions/{session_id}/invites", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"playerId": player_id})
    assert inv.status_code == 201, inv.text[:300]
    return inv.json()["bookingId"]


async def _class(teacher: dict, price: int = 6000) -> str:
    lesson = await world.lesson(teacher, kind="group", capacity=8, priceCents=price, methods=["card", "venmo", "cash"], audience="all")
    [s] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    return s["id"]


async def test_raised_price_invite_keeps_sixty_all_methods(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    person = await world.player("Pam Raise")
    kids = [await _junior(person, n, y) for n, y in (("Ann Raise", 2015), ("Ben Raise", 2016), ("Cyd Raise", 2017))]
    await db.db.query(
        "INSERT INTO payment_methods (id, user_id, processor, brand, last4, is_default) VALUES ('pm_raise', $1, 'dev', 'visa', '4242', true)",
        [person["userId"]],
    )
    coach = await on_the_phone(teacher)
    mine = await on_the_phone(person)
    seed = await _class(teacher, 1000)
    made0 = await api.post(
        "/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": seed, "playerIds": [k["id"] for k in kids], "method": "cash"}
    )
    assert made0.status_code == 201, made0.text[:300]
    session_id = await _class(teacher)
    bids = [await _invite(api, coach, mine, session_id, k["id"]) for k in kids]
    await db.db.query("UPDATE sessions SET price_cents = 9000 WHERE id = $1", [session_id])
    for bid in bids:
        page = (await api.get(f"/v1/bookings/{bid}", headers=mine)).json()
        opts = {o["method"]: (o["priceCents"], o["processingFeeCents"], o["totalCents"]) for o in page["invite"]["payOptions"]}
        assert opts == {"card": (6000, 211, 6211), "venmo": (6000, 0, 6000), "cash": (6000, 0, 6000)}, opts
    acc = await api.post(f"/v1/bookings/{bids[0]}/accept-invite", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "card"})
    assert acc.status_code == 200, acc.text[:300]
    [pay] = await db.db.query("SELECT amount_cents AS a, processing_fee_cents AS f FROM payments WHERE booking_id = $1", [bids[0]])
    assert (pay["a"], pay["f"], pay["a"] + pay["f"]) == (6000, 211, 6211)
    for bid, method in ((bids[1], "venmo"), (bids[2], "cash")):
        acc = await api.post(f"/v1/bookings/{bid}/accept-invite", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": method})
        assert acc.status_code == 200, acc.text[:300]
        [row] = await db.db.query("SELECT price_cents AS price FROM bookings WHERE id = $1", [bid])
        assert row["price"] == 6000


async def test_lowered_price_invite_follows_down(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    person = await world.player("Pam Lower")
    kid = await _junior(person, "Noah Lower", 2015)
    await db.db.query(
        "INSERT INTO payment_methods (id, user_id, processor, brand, last4, is_default) VALUES ('pm_lower', $1, 'dev', 'visa', '4242', true)",
        [person["userId"]],
    )
    coach = await on_the_phone(teacher)
    mine = await on_the_phone(person)
    seed = await _class(teacher, 1000)
    made0 = await api.post(
        "/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": seed, "playerIds": [kid["id"]], "method": "cash"}
    )
    assert made0.status_code == 201, made0.text[:300]
    session_id = await _class(teacher)
    bid = await _invite(api, coach, mine, session_id, kid["id"])
    await db.db.query("UPDATE sessions SET price_cents = 4500 WHERE id = $1", [session_id])
    page = (await api.get(f"/v1/bookings/{bid}", headers=mine)).json()
    opts = {o["method"]: (o["priceCents"], o["processingFeeCents"], o["totalCents"]) for o in page["invite"]["payOptions"]}
    assert opts["venmo"] == (6000, 0, 6000) and opts["cash"] == (6000, 0, 6000)
    assert opts["card"][0] == 6000 and opts["card"][2] == 6000 + opts["card"][1]
    acc = await api.post(f"/v1/bookings/{bid}/accept-invite", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "card"})
    assert acc.status_code == 200, acc.text[:300]
    [pay] = await db.db.query("SELECT amount_cents AS a, processing_fee_cents AS f FROM payments WHERE booking_id = $1", [bid])
    assert (pay["a"], pay["f"]) == (opts["card"][0], opts["card"][1])


async def test_invite_late_fee_follows_booking_price(api: httpx.AsyncClient) -> None:
    for late_pct, fee in ((50, 3000), (100, 6000)):
        teacher = await _coach(late_pct)
        person = await world.player(f"Pam Fee{late_pct}")
        kid = await world.junior(person, f"Noah Fee{late_pct}", 2015)
        coach = await on_the_phone(teacher)
        mine = await on_the_phone(person)
        seed = await _class(teacher, 1000)
        made0 = await api.post(
            "/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": seed, "playerIds": [kid["id"]], "method": "cash"}
        )
        assert made0.status_code == 201, made0.text[:300]
        session_id = await _class(teacher)
        bid = await _invite(api, coach, mine, session_id, kid["id"])
        await db.db.query(
            "UPDATE sessions SET price_cents = 9000, starts_at = now() + interval '2 hours', ends_at = now() + interval '3 hours' WHERE id = $1", [session_id]
        )
        acc = await api.post(f"/v1/bookings/{bid}/accept-invite", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
        assert acc.status_code == 200, acc.text[:300]
        page = (await api.get(f"/v1/bookings/{bid}", headers=mine)).json()
        assert page["cancelQuote"] is not None and page["cancelQuote"]["players"][0]["money"]["lateFeeCents"] == fee, page["cancelQuote"]


async def test_invite_price_unchanged_as_before(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    person = await world.player("Pam Same")
    kid = await _junior(person, "Noah Same", 2015)
    coach = await on_the_phone(teacher)
    mine = await on_the_phone(person)
    seed = await _class(teacher, 1000)
    made0 = await api.post(
        "/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": seed, "playerIds": [kid["id"]], "method": "cash"}
    )
    assert made0.status_code == 201, made0.text[:300]
    session_id = await _class(teacher)
    bid = await _invite(api, coach, mine, session_id, kid["id"])
    page = (await api.get(f"/v1/bookings/{bid}", headers=mine)).json()
    opts = {o["method"]: (o["priceCents"], o["processingFeeCents"], o["totalCents"]) for o in page["invite"]["payOptions"]}
    assert opts == {"card": (6000, 211, 6211), "venmo": (6000, 0, 6000), "cash": (6000, 0, 6000)}, opts
