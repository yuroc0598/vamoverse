from uuid import uuid4

import httpx

from app.core import db
from app.domains.bookings.schemas import NewBooking
from app.domains.bookings.service import booking as booking_svc
from app.domains.bookings.service import checkout as checkout_svc
from app.domains.bookings.service import orders as orders_svc
from app.domains.bookings.service.allocation_holds import expire_holds
from app.domains.settlement.service.settlement import apply_processor_event
from tests import world
from tests.api.people import on_the_phone


async def _coach() -> dict:
    teacher = await world.coach()
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = 'acct_test', venmo_handle = 'alex-tennis' WHERE id = $1",
        [teacher["providerId"]],
    )
    return teacher


async def _kid(parent: dict, name: str) -> dict:
    junior = await world.junior(parent, name, 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    return junior


async def _held(teacher: dict, parent: dict, junior: dict, capacity: int = 1, price_cents: int = 4000) -> tuple[str, str]:
    group = await world.lesson(teacher, audience="juniors", kind="group", capacity=capacity, priceCents=price_cents, methods=["card"])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [group["offering"]["id"]])
    done = await booking_svc.book(
        db.db, parent, NewBooking.model_validate({"sessionId": session["id"], "playerIds": [junior["id"]], "method": "card"}), f"ord_{uuid4().hex[:8]}"
    )
    return done["booking"]["id"], session["id"]


async def _open(booking_id: str) -> dict:
    await checkout_svc.booking_checkout_url(db.db, booking_id)
    [payment] = await db.db.query("SELECT id, checkout_session_id FROM payments WHERE booking_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1", [booking_id])
    return payment


async def _fire(payment: dict, tag: str) -> str:
    return await apply_processor_event(
        db.db,
        f"evt_{tag}",
        {
            "type": "checkout.completed",
            "paymentId": payment["id"],
            "paymentIntentId": f"pi_dev_{tag}",
            "card": {"id": "pm_hold"},
            "sessionId": payment["checkout_session_id"],
        },
        "dev",
    )


async def _settle(booking_id: str, tag: str) -> str:
    payment = await _open(booking_id)
    await _fire(payment, tag)
    return payment["id"]


async def _let_expire(booking_id: str) -> None:
    await db.db.query("UPDATE bookings SET hold_expires_at = now() - interval '1 hour' WHERE id = $1", [booking_id])
    assert await expire_holds(db.db) >= 1


async def _money(booking_ids: list[str]) -> tuple[list[str], list[tuple[str, int, int]]]:
    books = [r["status"] for r in await db.db.query("SELECT status FROM bookings WHERE id = ANY($1)", [booking_ids])]
    pays = [
        (r["status"], r["amountCents"], r["refundCents"])
        for r in await db.db.query(
            'SELECT status, amount_cents AS "amountCents", refund_requested_cents AS "refundCents"'
            " FROM payments WHERE booking_id = ANY($1) ORDER BY created_at",
            [booking_ids],
        )
    ]
    return books, pays


async def test_late_pay_seat_free_before_cleanup_books(api: httpx.AsyncClient) -> None:
    teacher, parent = await _coach(), await world.player("Hold Parent")
    booking_id, _ = await _held(teacher, parent, await _kid(parent, "Hold Kid"))
    payment = await _open(booking_id)
    await db.db.query("UPDATE bookings SET hold_expires_at = now() - interval '1 hour' WHERE id = $1", [booking_id])
    await _fire(payment, "free_before")
    assert await _money([booking_id]) == (["confirmed"], [("succeeded", 4000, 0)])


async def test_late_notice_after_cleanup_books_nothing(api: httpx.AsyncClient) -> None:
    teacher, parent = await _coach(), await world.player("Hold Parent")
    booking_id, _ = await _held(teacher, parent, await _kid(parent, "Hold Kid"))
    payment = await _open(booking_id)
    await _let_expire(booking_id)
    await _fire(payment, "free_after")
    assert await _money([booking_id]) == (["expired"], [("canceled", 4000, 0)])


async def test_late_pay_seat_gone_before_cleanup_refunds_in_full(api: httpx.AsyncClient) -> None:
    teacher, parent, other = await _coach(), await world.player("Hold Parent"), await world.player("Sam Rivera")
    booking_id, session_id = await _held(teacher, parent, await _kid(parent, "Hold Kid"))
    intruder = await booking_svc.book(
        db.db, other, NewBooking.model_validate({"sessionId": session_id, "playerIds": [(await _kid(other, "Sam Kid"))["id"]], "method": "card"}), "ord_intrude"
    )
    await db.db.query("UPDATE bookings SET status = 'confirmed', payment_status = 'paid' WHERE id = $1", [intruder["booking"]["id"]])
    await db.db.query("UPDATE bookings SET hold_expires_at = now() - interval '1 hour' WHERE id = $1", [booking_id])
    await _settle(booking_id, "gone_before")
    assert await _money([booking_id]) == (["waitlisted"], [("refunded", 4000, 4000)])


async def test_late_pay_seat_gone_after_cleanup_refunds_in_full(api: httpx.AsyncClient) -> None:
    teacher, parent, other = await _coach(), await world.player("Hold Parent"), await world.player("Sam Rivera")
    booking_id, session_id = await _held(teacher, parent, await _kid(parent, "Hold Kid"))
    payment = await _open(booking_id)
    await _let_expire(booking_id)
    intruder = await booking_svc.book(
        db.db,
        other,
        NewBooking.model_validate({"sessionId": session_id, "playerIds": [(await _kid(other, "Sam Kid"))["id"]], "method": "card"}),
        "ord_intrude2",
    )
    await db.db.query("UPDATE bookings SET status = 'confirmed', payment_status = 'paid' WHERE id = $1", [intruder["booking"]["id"]])
    await _fire(payment, "gone_after")
    assert await _money([booking_id]) == (["expired"], [("canceled", 4000, 0)])


async def test_notice_twice_books_once(api: httpx.AsyncClient) -> None:
    teacher, parent = await _coach(), await world.player("Hold Parent")
    booking_id, _ = await _held(teacher, parent, await _kid(parent, "Hold Kid"))
    payment = await _open(booking_id)
    await db.db.query("UPDATE bookings SET hold_expires_at = now() - interval '1 hour' WHERE id = $1", [booking_id])
    assert await _fire(payment, "twice_a") == "processed"
    assert await _fire(payment, "twice_a") == "duplicate"
    assert await _fire(payment, "twice_b") == "processed"
    assert await _money([booking_id]) == (["confirmed"], [("succeeded", 4000, 0)])


async def test_expired_hold_with_live_page_books_nothing(api: httpx.AsyncClient) -> None:
    teacher, parent = await _coach(), await world.player("Hold Parent")
    booking_id, _ = await _held(teacher, parent, await _kid(parent, "Hold Kid"))
    payment = await _open(booking_id)
    await db.db.query("UPDATE bookings SET status = 'expired', hold_expires_at = NULL WHERE id = $1", [booking_id])
    await _fire(payment, "live_expired")
    assert await _money([booking_id]) == (["expired"], [("canceled", 4000, 0)])


async def test_two_notices_at_once_book_once(api: httpx.AsyncClient) -> None:
    import asyncio

    teacher, parent = await _coach(), await world.player("Hold Parent")
    booking_id, _ = await _held(teacher, parent, await _kid(parent, "Hold Kid"))
    payment = await _open(booking_id)
    await db.db.query("UPDATE bookings SET hold_expires_at = now() - interval '1 hour' WHERE id = $1", [booking_id])
    first, second = await asyncio.gather(_fire(payment, "race_a"), _fire(payment, "race_b"))
    assert sorted([first, second]) == ["processed", "processed"]
    assert await _money([booking_id]) == (["confirmed"], [("succeeded", 4000, 0)])


async def test_let_go_then_old_page_pays_nothing(api: httpx.AsyncClient) -> None:
    teacher, parent = await _coach(), await world.player("Hold Parent")
    booking_id, _ = await _held(teacher, parent, await _kid(parent, "Hold Kid"))
    payment = await _open(booking_id)
    mine = await on_the_phone(parent)
    let_go = await api.post(f"/v1/bookings/{booking_id}/release-checkout", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})
    assert let_go.is_success, let_go.text[:300]
    await _fire(payment, "let_go")
    assert await _money([booking_id]) == (["expired"], [("canceled", 4000, 0)])


async def _offered(api: httpx.AsyncClient) -> tuple[dict, str]:
    teacher, p1, p2 = await _coach(), await world.player("Off Parent"), await world.player("Wait Parent")
    k1, k2 = await _kid(p1, "Off Kid"), await _kid(p2, "Wait Kid")
    group = await world.lesson(teacher, audience="juniors", kind="group", capacity=1, priceCents=4000, methods=["card"])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [group["offering"]["id"]])
    b1 = await booking_svc.book(db.db, p1, NewBooking.model_validate({"sessionId": session["id"], "playerIds": [k1["id"]], "method": "card"}), "ord_off1")
    b2 = await booking_svc.book(db.db, p2, NewBooking.model_validate({"sessionId": session["id"], "playerIds": [k2["id"]], "method": "card"}), "ord_off2")
    cancel = await api.post(f"/v1/bookings/{b1['booking']['id']}/cancel", headers={**await on_the_phone(p1), "Idempotency-Key": uuid4().hex}, json={})
    assert cancel.status_code == 200, cancel.text[:300]
    return p2, b2["booking"]["id"]


async def test_take_run_out_offer_books_nothing(api: httpx.AsyncClient) -> None:
    parent, booking_id = await _offered(api)
    [s] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [booking_id])
    assert s["status"] == "offered"
    mine = await on_the_phone(parent)
    detail = (await api.get(f"/v1/bookings/{booking_id}", headers=mine)).json()
    await db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '1 hour' WHERE id = $1", [booking_id])
    take = await api.post(
        f"/v1/bookings/{booking_id}/take-offer",
        headers={**mine, "Idempotency-Key": uuid4().hex},
        json={"version": detail["waitPlace"]["version"], "method": "card"},
    )
    assert take.status_code == 409, take.text[:300]
    assert await _money([booking_id]) == (["expired"], [])


async def test_accept_run_out_invite_books_nothing(api: httpx.AsyncClient) -> None:
    from app.domains.connections.service.connections import accept_request, request_connection

    teacher, parent = await _coach(), await world.player("Inv Parent")
    mine = await on_the_phone(parent)
    asked = await request_connection(db.db, parent, teacher["userId"], None)
    await accept_request(db.db, teacher, asked["requestId"])
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=4000, methods=["cash"], startTime="18:00", forPlayerId=parent["playerId"])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    [booking] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND status = 'invited'", [session["id"]])
    await db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '1 hour' WHERE id = $1", [booking["id"]])
    assert await expire_holds(db.db) >= 1
    accept = await api.post(f"/v1/bookings/{booking['id']}/accept-invite", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"allInSeries": False})
    assert accept.status_code in (404, 409), accept.text[:300]
    assert await _money([booking["id"]]) == (["expired"], [])


async def test_price_changed_old_page_pays_nothing(api: httpx.AsyncClient) -> None:
    teacher, parent = await _coach(), await world.player("Hold Parent")
    booking_id, _ = await _held(teacher, parent, await _kid(parent, "Hold Kid"))
    payment = await _open(booking_id)
    await db.db.query("UPDATE bookings SET price_cents = 5000 WHERE id = $1", [booking_id])
    await _fire(payment, "price_up")
    assert await _money([booking_id]) == (["held"], [("canceled", 4000, 0)])


async def test_time_changed_old_page_pays_nothing(api: httpx.AsyncClient) -> None:
    teacher, parent = await _coach(), await world.player("Hold Parent")
    booking_id, session_id = await _held(teacher, parent, await _kid(parent, "Hold Kid"))
    payment = await _open(booking_id)
    await db.db.query("UPDATE sessions SET starts_at = starts_at + interval '1 hour', ends_at = ends_at + interval '1 hour' WHERE id = $1", [session_id])
    await _fire(payment, "time_up")
    assert await _money([booking_id]) == (["held"], [("canceled", 4000, 0)])


async def test_balance_on_confirmed_booking_pays_in_full(api: httpx.AsyncClient) -> None:
    teacher, parent = await _coach(), await world.player("Bal Parent")
    group = await world.lesson(teacher, audience="juniors", kind="group", capacity=4, priceCents=4000, methods=["card", "cash"])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [group["offering"]["id"]])
    done = await booking_svc.book(
        db.db,
        parent,
        NewBooking.model_validate({"sessionId": session["id"], "playerIds": [(await _kid(parent, "Bal Kid"))["id"]], "method": "cash"}),
        "ord_bal",
    )
    booking_id = done["booking"]["id"]
    assert await expire_holds(db.db) == 0
    await checkout_svc.balance_checkout_url(db.db, booking_id)
    [payment] = await db.db.query("SELECT id, checkout_session_id FROM payments WHERE booking_id = $1 ORDER BY created_at DESC LIMIT 1", [booking_id])
    await _fire(payment, "balance")
    [b] = await db.db.query("SELECT status, payment_status FROM bookings WHERE id = $1", [booking_id])
    assert (b["status"], b["payment_status"]) == ("confirmed", "paid")
    assert await _money([booking_id]) == (["confirmed"], [("succeeded", 4000, 0)])


async def test_late_fee_payment_pays_in_full(api: httpx.AsyncClient) -> None:
    teacher, parent = await _coach(), await world.player("Fee Parent")
    group = await world.lesson(teacher, audience="juniors", kind="group", capacity=4, priceCents=4000, methods=["card", "cash"])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [group["offering"]["id"]])
    done = await booking_svc.book(
        db.db,
        parent,
        NewBooking.model_validate({"sessionId": session["id"], "playerIds": [(await _kid(parent, "Fee Kid"))["id"]], "method": "cash"}),
        "ord_fee",
    )
    booking_id = done["booking"]["id"]
    await db.db.query("UPDATE sessions SET starts_at = now() + interval '1 hour', ends_at = now() + interval '2 hours' WHERE id = $1", [session["id"]])
    mine = await on_the_phone(parent)
    cancel = await api.post(f"/v1/bookings/{booking_id}/cancel", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})
    assert cancel.status_code == 200, cancel.text[:300]
    [b] = await db.db.query("SELECT status, payment_status, balance_due_cents FROM bookings WHERE id = $1", [booking_id])
    assert (b["status"], b["payment_status"], b["balance_due_cents"]) == ("late_cancelled", "due", 2000)
    await checkout_svc.balance_checkout_url(db.db, booking_id)
    [payment] = await db.db.query("SELECT id, checkout_session_id FROM payments WHERE booking_id = $1 ORDER BY created_at DESC LIMIT 1", [booking_id])
    await _fire(payment, "fee")
    [after] = await db.db.query("SELECT status, payment_status, balance_due_cents FROM bookings WHERE id = $1", [booking_id])
    assert (after["status"], after["payment_status"], after["balance_due_cents"]) == ("late_cancelled", "paid", None)
    assert await _money([booking_id]) == (["late_cancelled"], [("succeeded", 2000, 0)])


async def test_paid_in_time_survives_cleanup(api: httpx.AsyncClient) -> None:
    teacher, parent = await _coach(), await world.player("Hold Parent")
    booking_id, _ = await _held(teacher, parent, await _kid(parent, "Hold Kid"))
    await _settle(booking_id, "intime")
    assert await expire_holds(db.db) == 0
    assert await _money([booking_id]) == (["confirmed"], [("succeeded", 4000, 0)])


async def test_expired_hold_says_not_held(api: httpx.AsyncClient) -> None:
    teacher, parent = await _coach(), await world.player("Hold Parent")
    booking_id, _ = await _held(teacher, parent, await _kid(parent, "Hold Kid"))
    await _let_expire(booking_id)
    detail = (await api.get(f"/v1/bookings/{booking_id}", headers=await on_the_phone(parent))).json()
    assert detail["headline"]["title"] == "This spot isn’t held any more."
    assert detail["waitPlace"] is None and detail["joinCard"] is None


async def test_expired_offer_keeps_its_panel(api: httpx.AsyncClient) -> None:
    parent, booking_id = await _offered(api)
    await db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '1 hour' WHERE id = $1", [booking_id])
    assert await expire_holds(db.db) >= 1
    detail = (await api.get(f"/v1/bookings/{booking_id}", headers=await on_the_phone(parent))).json()
    assert (detail["waitPlace"]["state"], detail["waitPlace"]["endReason"]) == ("ended", "expired")
    assert detail["headline"]["title"] == "This hold expired"


async def _order_pair(api: httpx.AsyncClient, capacity: int = 4) -> tuple[str, str, list[str]]:
    teacher, parent = await _coach(), await world.player("Ord Parent")
    k1, k2 = await _kid(parent, "Noah Kim"), await _kid(parent, "Leo Kim")
    group = await world.lesson(teacher, audience="juniors", kind="group", capacity=capacity, priceCents=4000, methods=["card"])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [group["offering"]["id"]])
    done = await booking_svc.book(
        db.db, parent, NewBooking.model_validate({"sessionId": session["id"], "playerIds": [k1["id"], k2["id"]], "method": "card"}), f"ord_{uuid4().hex[:8]}"
    )
    bids = [b["id"] for b in done["bookings"]]
    [order_row] = await db.db.query("SELECT order_id FROM bookings WHERE id = $1", [bids[0]])
    await orders_svc.booking_order_checkout_url(db.db, order_row["order_id"])
    return teacher, session["id"], bids


async def test_group_late_pay_with_room_books_both(api: httpx.AsyncClient) -> None:
    _, _, bids = await _order_pair(api)
    await db.db.query("UPDATE bookings SET hold_expires_at = now() - interval '1 hour' WHERE id = ANY($1)", [bids])
    [lead] = await db.db.query("SELECT id, checkout_session_id FROM payments WHERE booking_id = ANY($1) AND id = checkout_lead_id", [bids])
    await _fire(lead, "group_room")
    assert await _money(bids) == (["confirmed", "confirmed"], [("succeeded", 4000, 0), ("succeeded", 4000, 0)])


async def test_group_late_notice_after_cleanup_books_nothing(api: httpx.AsyncClient) -> None:
    _, _, bids = await _order_pair(api)
    [lead] = await db.db.query("SELECT id, checkout_session_id FROM payments WHERE booking_id = ANY($1) AND id = checkout_lead_id", [bids])
    await db.db.query("UPDATE bookings SET hold_expires_at = now() - interval '1 hour' WHERE id = ANY($1)", [bids])
    assert await expire_holds(db.db) == 2
    await _fire(lead, "group_after")
    assert await _money(bids) == (["expired", "expired"], [("canceled", 4000, 0), ("canceled", 4000, 0)])


async def test_group_late_pay_without_room_refunds_both(api: httpx.AsyncClient) -> None:
    _, session_id, bids = await _order_pair(api, capacity=2)
    other = await world.player("Full Parent")
    intruders = await booking_svc.book(
        db.db, other, NewBooking.model_validate({"sessionId": session_id, "playerIds": [(await _kid(other, "Full Kid"))["id"]], "method": "card"}), "ord_full"
    )
    await db.db.query("UPDATE bookings SET status = 'confirmed', payment_status = 'paid' WHERE id = $1", [intruders["booking"]["id"]])
    other2 = await world.player("Full Parent Two")
    intruders2 = await booking_svc.book(
        db.db,
        other2,
        NewBooking.model_validate({"sessionId": session_id, "playerIds": [(await _kid(other2, "Full Kid Two"))["id"]], "method": "card"}),
        "ord_full2",
    )
    await db.db.query("UPDATE bookings SET status = 'confirmed', payment_status = 'paid' WHERE id = $1", [intruders2["booking"]["id"]])
    await db.db.query("UPDATE bookings SET hold_expires_at = now() - interval '1 hour' WHERE id = ANY($1)", [bids])
    [lead] = await db.db.query("SELECT id, checkout_session_id FROM payments WHERE booking_id = ANY($1) AND id = checkout_lead_id", [bids])
    await _fire(lead, "group_full")
    assert await _money(bids) == (["waitlisted", "waitlisted"], [("refunded", 4000, 4000), ("refunded", 4000, 4000)])
