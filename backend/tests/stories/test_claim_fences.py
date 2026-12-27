import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal


async def _card_teacher(api: httpx.AsyncClient) -> dict:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    coach = await on_the_phone(teacher)
    assert (await api.post("/v1/coach/payouts/connect", headers=coach)).status_code == 200
    assert (await api.post("/v1/coach/payouts/refresh", headers=coach)).status_code == 200
    handle = await api.patch("/v1/coach/pay-methods", headers=coach, json={"venmoHandle": "alex-tennis"})
    assert handle.status_code == 200, handle.text[:200]
    return teacher


async def _card_order(api: httpx.AsyncClient, teacher: dict) -> tuple[dict, dict, str]:
    group = await world.lesson(teacher, priceCents=5000, methods=["card", "venmo"], audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    person = await world.player("Parent Person")
    junior = await world.junior(person, "Junior Person", 2016)
    await _db.db.query("UPDATE players SET ntrp = 3.0 WHERE id = $1", [junior["id"]])
    [mine] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [person["userId"]])
    booking = await world.booked(person, session["id"], method="venmo", playerIds=[mine["id"], junior["id"]])
    assert booking["order"]["totalCents"] == 10000
    oid = booking["order"]["id"]
    checkout = await api.post(f"/v1/orders/{oid}/pay-by-card", headers=await on_the_phone(person))
    assert checkout.status_code == 200, checkout.text[:200]
    return teacher, person, oid


async def test_pending_card_checkout_blocks_the_family_claim(api: httpx.AsyncClient) -> None:
    _, person, oid = await _card_order(api, await _card_teacher(api))
    mine = await on_the_phone(person)
    blocked = await api.post(f"/v1/orders/{oid}/mark-sent", headers=mine, json={"method": "venmo"})
    assert refusal(blocked)[0:2] == (409, "conflict"), blocked.text[:200]
    [row] = await _db.db.query("SELECT count(*)::int AS n FROM payments WHERE order_id = $1 AND status = 'pending'", [oid])
    assert row["n"] == 2


async def test_cancelled_member_closes_the_order_checkout(api: httpx.AsyncClient) -> None:
    teacher = await _card_teacher(api)
    group = await world.lesson(teacher, priceCents=5000, methods=["card", "venmo"], audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    person = await world.player("Parent Person")
    junior = await world.junior(person, "Junior Person", 2016)
    await _db.db.query("UPDATE players SET ntrp = 3.0 WHERE id = $1", [junior["id"]])
    [mine_id] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [person["userId"]])
    booking = await world.booked(person, session["id"], method="venmo", playerIds=[mine_id["id"], junior["id"]])
    oid = booking["order"]["id"]
    mine = await on_the_phone(person)
    checkout = await api.post(f"/v1/orders/{oid}/pay-by-card", headers=mine)
    assert checkout.status_code == 200, checkout.text[:200]
    booked = {row["player_id"]: row["id"] for row in await _db.db.query("SELECT id, player_id FROM bookings WHERE order_id = $1", [oid])}
    left, kept = booked[mine_id["id"]], booked[junior["id"]]
    gone = await api.post(f"/v1/bookings/{left}/cancel", headers=mine, json={})
    assert gone.status_code == 200, gone.text[:200]
    [open] = await _db.db.query("SELECT count(*)::int AS n FROM payments WHERE order_id = $1 AND status = 'pending'", [oid])
    assert open["n"] == 0
    sent = await api.post(f"/v1/orders/{oid}/mark-sent", headers=mine, json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    rows = await _db.db.query("SELECT id, status, sent_at IS NOT NULL AS sent, sent_cents AS cents FROM bookings WHERE order_id = $1", [oid])
    after = {row["id"]: (row["status"], row["sent"], row["cents"]) for row in rows}
    assert after == {left: ("cancelled", False, None), kept: ("confirmed", True, 5000)}
    [open] = await _db.db.query("SELECT count(*)::int AS n FROM payments WHERE order_id = $1 AND status = 'pending'", [oid])
    assert open["n"] == 0


async def test_stranger_cannot_release_or_claim(api: httpx.AsyncClient) -> None:
    _, _, oid = await _card_order(api, await _card_teacher(api))
    stranger = await on_the_phone(await world.player("Stranger Person"))
    [bid] = await _db.db.query("SELECT id FROM bookings WHERE order_id = $1 LIMIT 1", [oid])
    assert (await api.post(f"/v1/bookings/{bid['id']}/release-checkout", headers=stranger, json={})).status_code in (403, 404)
    assert (await api.post(f"/v1/orders/{oid}/mark-sent", headers=stranger, json={"method": "venmo"})).status_code in (403, 404)
