import httpx

from app.core import db as _db
from app.domains.bookings.service.allocation_holds import expire_holds
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people


async def test_hold_confirms_on_payment_and_refunds_by_policy(api: httpx.AsyncClient) -> None:
    _coach = await people.card_coach(api)
    teacher = await people.teacher("Alex Rivera")
    early = await world.lesson(teacher, priceCents=4000, methods=["card"])
    early_id = {"id": await people.session_id(early["offering"]["id"])}
    maya = await world.player("Maya Rao")
    phone = await on_the_phone(maya)
    booked = await api.post("/v1/bookings", headers=phone, json={"sessionId": early_id["id"]})
    assert booked.json()["booking"]["status"] == "held"
    assert "/dev/simulate?action=checkout" in booked.json()["checkoutUrl"]
    await people.pay_checkout(api, booked.json()["checkoutUrl"])
    [status] = await _db.db.query("SELECT status, payment_status FROM bookings WHERE id = $1", [booked.json()["booking"]["id"]])
    assert (status["status"], status["payment_status"]) == ("confirmed", "paid")
    [payment] = await _db.db.query(
        "SELECT amount_cents, processing_fee_cents, platform_fee_cents, status FROM payments WHERE booking_id = $1", [booked.json()["booking"]["id"]]
    )
    assert (payment["amount_cents"], payment["processing_fee_cents"], payment["platform_fee_cents"], payment["status"]) == (4000, 151, 80, "succeeded")
    detail = await api.get(f"/v1/bookings/{booked.json()['booking']['id']}", headers=phone)
    assert detail.json()["cancelTerms"]["summary"] == "Full refund: $41.51 back to your card."
    cancelled = await api.post(f"/v1/bookings/{booked.json()['booking']['id']}/cancel", headers=phone, json={})
    assert cancelled.json()["summary"] == "Full refund: $41.51 back to your card."
    [refund] = await _db.db.query("SELECT refunded_cents, fee_refunded_cents, status FROM payments WHERE booking_id = $1", [booked.json()["booking"]["id"]])
    assert (refund["refunded_cents"], refund["fee_refunded_cents"], refund["status"]) == (4000, 151, "refunded")


async def test_late_cancel_keeps_half_and_the_card_fee(api: httpx.AsyncClient) -> None:
    _coach = await people.card_coach(api)
    teacher = await people.teacher("Alex Rivera")
    soon = await world.lesson(teacher, priceCents=4000, methods=["card"], startTime="07:00")
    soon_id = {"id": await people.session_id(soon["offering"]["id"])}
    await people.soon(soon_id["id"])
    maya = await world.player("Maya Rao")
    phone = await on_the_phone(maya)
    late = await api.post("/v1/bookings", headers=phone, json={"sessionId": soon_id["id"]})
    await people.pay_checkout(api, late.json()["checkoutUrl"])
    done = await api.post(f"/v1/bookings/{late.json()['booking']['id']}/cancel", headers=phone, json={})
    assert done.json()["summary"] == "Late cancellation: $20 back (50% fee). The $1.51 card fee isn’t given back."
    [row] = await _db.db.query("SELECT status, payment_status FROM bookings WHERE id = $1", [late.json()["booking"]["id"]])
    assert (row["status"], row["payment_status"]) == ("late_cancelled", "paid")
    [refund] = await _db.db.query("SELECT refunded_cents, status FROM payments WHERE booking_id = $1", [late.json()["booking"]["id"]])
    assert (refund["refunded_cents"], refund["status"]) == (2000, "partially_refunded")


async def test_waitlist_offer_expires_and_late_payment_is_cancelled(api: httpx.AsyncClient) -> None:
    _coach = await people.card_coach(api)
    teacher = await people.teacher("Alex Rivera")
    one = await world.lesson(teacher, priceCents=3000, methods=["card"], capacity=1)
    session_id = {"id": await people.session_id(one["offering"]["id"])}
    ann = await on_the_phone(await world.player("Ann Rao"))
    bea = await on_the_phone(await world.player("Bea Rao"))
    cat = await on_the_phone(await world.player("Cat Rao"))
    ann_booking = await api.post("/v1/bookings", headers=ann, json={"sessionId": session_id["id"]})
    await people.pay_checkout(api, ann_booking.json()["checkoutUrl"])
    bea_booking = await api.post("/v1/bookings", headers=bea, json={"sessionId": session_id["id"]})
    cat_booking = await api.post("/v1/bookings", headers=cat, json={"sessionId": session_id["id"]})
    assert (bea_booking.json()["booking"]["status"], cat_booking.json()["booking"]["status"]) == ("waitlisted", "waitlisted")
    await api.post(f"/v1/bookings/{ann_booking.json()['booking']['id']}/cancel", headers=ann, json={})
    [offered] = await _db.db.query("SELECT status FROM bookings WHERE id = $1", [bea_booking.json()["booking"]["id"]])
    assert offered["status"] == "offered"
    bea_id = bea_booking.json()["booking"]["id"]
    bea_detail = (await api.get(f"/v1/bookings/{bea_id}", headers=bea)).json()
    bea_take = await api.post(
        f"/v1/bookings/{bea_id}/take-offer",
        headers={**bea, "Idempotency-Key": "bea-take-1"},
        json={"version": bea_detail["waitPlace"]["version"], "method": "card"},
    )
    assert bea_take.status_code == 200, bea_take.text[:300]
    assert bea_take.json()["checkoutUrl"]
    await _db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '1 minute' WHERE id = $1", [bea_id])

    assert await expire_holds(_db.db) >= 1
    assert (await _db.db.query("SELECT status FROM bookings WHERE id = $1", [bea_id]))[0]["status"] == "expired"
    assert (await _db.db.query("SELECT status FROM bookings WHERE id = $1", [cat_booking.json()["booking"]["id"]]))[0]["status"] == "offered"
    cat_id = cat_booking.json()["booking"]["id"]
    cat_detail = (await api.get(f"/v1/bookings/{cat_id}", headers=cat)).json()
    cat_take = await api.post(
        f"/v1/bookings/{cat_id}/take-offer",
        headers={**cat, "Idempotency-Key": "cat-take-1"},
        json={"version": cat_detail["waitPlace"]["version"], "method": "card"},
    )
    assert cat_take.status_code == 200, cat_take.text[:300]
    await people.pay_checkout(api, cat_take.json()["checkoutUrl"])
    [paid] = await _db.db.query("SELECT status, payment_status FROM bookings WHERE id = $1", [cat_id])
    assert (paid["status"], paid["payment_status"]) == ("confirmed", "paid")
    await people.pay_checkout(api, bea_take.json()["checkoutUrl"])
    [late] = await _db.db.query("SELECT status, payment_status FROM bookings WHERE id = $1", [bea_id])
    assert (late["status"], late["payment_status"]) == ("expired", "due")
    [pay] = await _db.db.query("SELECT status, refunded_cents FROM payments WHERE booking_id = $1", [bea_id])
    assert (pay["status"], pay["refunded_cents"]) == ("canceled", 0)


async def test_unpaid_hold_expires_and_frees_the_seat(api: httpx.AsyncClient) -> None:
    _coach = await people.card_coach(api)
    teacher = await people.teacher("Alex Rivera")
    one = await world.lesson(teacher, priceCents=3000, methods=["card"], capacity=1)
    session_id = {"id": await people.session_id(one["offering"]["id"])}
    maya = await on_the_phone(await world.player("Maya Rao"))
    held = await api.post("/v1/bookings", headers=maya, json={"sessionId": session_id["id"]})
    await _db.db.query("UPDATE bookings SET hold_expires_at = now() - interval '1 minute' WHERE id = $1", [held.json()["booking"]["id"]])
    await api.get("/v1/todo", headers=maya)

    await expire_holds(_db.db)
    [gone] = await _db.db.query("SELECT status FROM bookings WHERE id = $1", [held.json()["booking"]["id"]])
    assert gone["status"] == "expired"
    assert (await _db.db.query("SELECT status FROM payments WHERE booking_id = $1", [held.json()["booking"]["id"]]))[0]["status"] == "canceled"
    sam = await api.post("/v1/bookings", headers=await on_the_phone(await world.player("Sam Rao")), json={"sessionId": session_id["id"]})
    assert sam.json()["booking"]["status"] == "held"


async def test_card_saved_once_charges_later_bookings_at_once(api: httpx.AsyncClient) -> None:
    _coach = await people.card_coach(api)
    teacher = await people.teacher("Alex Rivera")
    week = await world.lesson(
        teacher,
        kind="private",
        capacity=1,
        priceCents=9000,
        methods=["card"],
        cardTiming="after_session",
        repeatWeekdays=[0, 1, 2, 3, 4, 5, 6],
        endDate=world.in_days(3),
    )
    ids = (await people.session_ids(week["offering"]["id"]))[:2]
    maya = await on_the_phone(await world.player("Maya Rao"))
    first = await api.post("/v1/bookings", headers=maya, json={"sessionId": ids[0]})
    assert first.json()["booking"]["status"] == "held"
    await people.pay_checkout(api, first.json()["checkoutUrl"])
    assert (await _db.db.query("SELECT status, payment_status FROM bookings WHERE id = $1", [first.json()["booking"]["id"]]))[0] == {
        "status": "confirmed",
        "payment_status": "due",
    }
    second = await api.post("/v1/bookings", headers=maya, json={"sessionId": ids[1]})
    assert second.json()["booking"]["status"] == "confirmed"
    assert second.json()["checkoutUrl"] is None
