from datetime import date, timedelta
from uuid import uuid4

import httpx

from app.core import db
from app.domains.bookings.coach_schemas import CancelSession, MarkPaid
from app.domains.bookings.service import coach as coach_service
from app.domains.bookings.service import coach_sessions as coach_sessions_svc
from app.domains.connections.service.connections import accept_request, request_connection
from app.domains.packages.schemas import NewPackage
from app.domains.packages.service import packages as packages_svc
from app.domains.packages.service.sell import buy_package
from app.domains.schedule.schemas import UpdateSession
from app.domains.schedule.service.session_edit import update_session_flow
from tests import world
from tests.api.people import on_the_phone


async def _session_ids(offering_id: str) -> list[str]:
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [offering_id])
    return [row["id"] for row in rows]


async def _family(api: httpx.AsyncClient) -> tuple[dict, dict[str, str], str, str, str]:
    teacher = await world.coach()
    parent = await world.player("Pat Parent")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    junior = await world.junior(parent, "Kid One", 2015)
    second = await world.junior(parent, "Kid Two", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[junior["id"], second["id"]]])
    return teacher, await on_the_phone(parent), junior["id"], second["id"], teacher["providerId"]


async def _book(api: httpx.AsyncClient, mine: dict[str, str], session_id: str, player_id: str) -> str:
    made = await api.post(
        "/v1/bookings",
        headers={**mine, "Idempotency-Key": uuid4().hex},
        json={"sessionId": session_id, "playerIds": [player_id], "method": "cash"},
    )
    assert made.status_code == 201, made.text[:200]
    return made.json()["booking"]["id"]


async def _paid_booking(api: httpx.AsyncClient, teacher: dict, mine: dict[str, str], junior_id: str, **lesson: object) -> str:
    lesson_out = await world.lesson(teacher, kind="private", capacity=1, priceCents=4000, methods=["cash"], audience="all", **lesson)
    booking_id = await _book(api, mine, (await _session_ids(lesson_out["offering"]["id"]))[0], junior_id)
    await coach_service.mark_booking_paid(db.db, teacher["providerId"], booking_id, MarkPaid(method="cash"))
    return booking_id


async def _refunds_due(booking_id: str) -> list[dict]:
    return [dict(row) for row in await db.db.query("SELECT amount_cents, method FROM refunds_due WHERE booking_id = $1", [booking_id])]


async def test_family_books_two_children_with_one_payment(api: httpx.AsyncClient) -> None:
    teacher, mine, first_id, second_id, _ = await _family(api)
    lesson = await world.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["cash"], startTime="18:00", audience="all")
    made = await api.post(
        "/v1/bookings",
        headers={**mine, "Idempotency-Key": uuid4().hex},
        json={"sessionId": (await _session_ids(lesson["offering"]["id"]))[0], "playerIds": [first_id, second_id], "method": "cash"},
    )
    assert made.status_code == 201, made.text[:200]
    body = made.json()
    assert (body["order"]["totalCents"], body["checkoutBookingIds"]) == (8000, [])
    rows = await db.db.query("SELECT DISTINCT order_id FROM bookings WHERE booked_by_user_id = $1", [body["booking"]["bookedByUserId"]])
    assert (len(rows), rows[0]["order_id"] is not None) == (1, True)


async def test_free_cancel_sends_cash_back(api: httpx.AsyncClient) -> None:
    teacher, mine, junior_id, _, _ = await _family(api)
    booking_id = await _paid_booking(api, teacher, mine, junior_id, startTime="18:00")
    cancelled = await api.post(f"/v1/bookings/{booking_id}/cancel", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})
    assert cancelled.status_code == 200
    assert cancelled.json()["summary"] == "Alex will send your $40 back in cash."
    seen = (await api.get(f"/v1/bookings/{booking_id}", headers=mine)).json()
    assert (seen["booking"]["status"], seen["balanceDueCents"]) == ("cancelled", 0)
    assert seen["refundDirect"] == {
        "amountCents": 4000,
        "method": "cash",
        "payeeName": "Alex Rivera",
        "confirm": "Did you send Kid One $40 in cash?",
    }
    assert await _refunds_due(booking_id) == [{"amount_cents": 4000, "method": "cash"}]


async def test_late_cancel_keeps_the_fee(api: httpx.AsyncClient) -> None:
    teacher, mine, junior_id, _, provider_id = await _family(api)
    await db.db.query("UPDATE providers SET cancel_window_hours = 72, late_cancel_fee_pct = 50 WHERE id = $1", [provider_id])
    booking_id = await _paid_booking(api, teacher, mine, junior_id, startTime="18:00")
    cancelled = await api.post(f"/v1/bookings/{booking_id}/cancel", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})
    assert cancelled.json()["summary"] == "Late cancellation (50% fee): Alex will send your $20 back in cash."
    seen = (await api.get(f"/v1/bookings/{booking_id}", headers=mine)).json()
    assert seen["refundDirect"]["amountCents"] == 2000
    assert await _refunds_due(booking_id) == [{"amount_cents": 2000, "method": "cash"}]


async def test_coach_cancel_refunds_in_full(api: httpx.AsyncClient) -> None:
    teacher, mine, junior_id, _, _ = await _family(api)
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=4000, methods=["cash"], startTime="19:00", audience="all")
    session_id = (await _session_ids(lesson["offering"]["id"]))[0]
    booking_id = await _book(api, mine, session_id, junior_id)
    await coach_service.mark_booking_paid(db.db, teacher["providerId"], booking_id, MarkPaid(method="cash"))
    assert teacher["providerId"] is not None
    out = await coach_sessions_svc.cancel_session(db.db, teacher["providerId"], session_id, CancelSession())
    assert (out["cancelled"], out["notified"], out["message"]) == (1, 1, "Cancelled 1 lesson. 1 player was told.")
    seen = (await api.get(f"/v1/bookings/{booking_id}", headers=mine)).json()
    assert seen["booking"]["status"] == "cancelled"
    assert seen["refundDirect"] == {
        "amountCents": 4000,
        "method": "cash",
        "payeeName": "Alex Rivera",
        "confirm": "Did you send Kid One $40 in cash?",
    }


async def test_move_keeps_the_money(api: httpx.AsyncClient) -> None:
    teacher, mine, junior_id, _, _ = await _family(api)
    day2 = date.today() + timedelta(days=2)
    weekday = day2.weekday()
    lesson = await world.lesson(
        teacher,
        kind="private",
        capacity=1,
        priceCents=4000,
        methods=["cash"],
        startTime="21:00",
        audience="all",
        startDate=day2.isoformat(),
        repeatWeekdays=[weekday, (weekday + 1) % 7],
        endDate=(date.today() + timedelta(days=9)).isoformat(),
    )
    first_id, second_id = (await _session_ids(lesson["offering"]["id"]))[:2]
    booking_id = await _book(api, mine, first_id, junior_id)
    await coach_service.mark_booking_paid(db.db, teacher["providerId"], booking_id, MarkPaid(method="cash"))
    moved = await api.post(f"/v1/bookings/{booking_id}/move", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": second_id})
    assert moved.status_code == 200
    seen = (await api.get(f"/v1/bookings/{booking_id}", headers=mine)).json()
    assert (seen["booking"]["sessionId"], seen["booking"]["paymentStatus"]) == (second_id, "paid_external")
    assert seen["rescheduledBy"] == "family"


async def _moved_session(api: httpx.AsyncClient, teacher: dict, mine: dict[str, str], junior_id: str) -> tuple[str, str]:
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=4000, methods=["cash"], startTime="18:00", audience="all")
    session_id = (await _session_ids(lesson["offering"]["id"]))[0]
    booking_id = await _book(api, mine, session_id, junior_id)
    assert teacher["providerId"] is not None
    later = UpdateSession.model_validate({"startTime": "19:00"})
    await update_session_flow(teacher["providerId"], session_id, later, allow_move=True)
    return booking_id, session_id


async def test_get_session_succeeds(api: httpx.AsyncClient) -> None:
    teacher, mine, _, _, _ = await _family(api)
    lesson = await world.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["cash"], startTime="18:00", audience="all")
    session_id = (await _session_ids(lesson["offering"]["id"]))[0]
    seen = await api.get(f"/v1/sessions/{session_id}", headers=mine)
    assert seen.status_code == 200
    body = seen.json()
    assert (body["session"]["id"], len(body["family"])) == (session_id, 3)
    visitor = await api.get(f"/v1/sessions/{session_id}")
    assert (visitor.status_code, visitor.json()["family"], visitor.json()["bookings"]) == (200, [], [])


async def test_move_targets_succeed(api: httpx.AsyncClient) -> None:
    teacher, mine, junior_id, _, _ = await _family(api)
    day2 = date.today() + timedelta(days=2)
    weekday = day2.weekday()
    lesson = await world.lesson(
        teacher,
        kind="private",
        capacity=1,
        priceCents=4000,
        methods=["cash"],
        startTime="21:00",
        audience="all",
        startDate=day2.isoformat(),
        repeatWeekdays=[weekday, (weekday + 1) % 7],
        endDate=(date.today() + timedelta(days=9)).isoformat(),
    )
    booking_id = await _book(api, mine, (await _session_ids(lesson["offering"]["id"]))[0], junior_id)
    targets = await api.get(f"/v1/bookings/{booking_id}/move-targets", headers=mine)
    assert targets.status_code == 200
    assert len(targets.json()["times"]) >= 1


async def test_answer_move_succeeds(api: httpx.AsyncClient) -> None:
    teacher, mine, junior_id, _, _ = await _family(api)
    booking_id, _ = await _moved_session(api, teacher, mine, junior_id)
    answered = await api.post(f"/v1/bookings/{booking_id}/answer-move", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"answer": "ok"})
    assert answered.status_code == 200
    assert answered.json()["message"]


async def test_accept_change_succeeds(api: httpx.AsyncClient) -> None:
    teacher, mine, junior_id, _, _ = await _family(api)
    booking_id, _ = await _moved_session(api, teacher, mine, junior_id)
    accepted = await api.post(f"/v1/bookings/{booking_id}/accept-change", headers={**mine, "Idempotency-Key": uuid4().hex})
    assert accepted.status_code == 200
    assert accepted.json()["bookingId"] == booking_id


async def test_decline_change_cancels_free(api: httpx.AsyncClient) -> None:
    teacher, mine, junior_id, _, _ = await _family(api)
    booking_id, _ = await _moved_session(api, teacher, mine, junior_id)
    declined = await api.post(f"/v1/bookings/{booking_id}/decline-change", headers={**mine, "Idempotency-Key": uuid4().hex})
    assert declined.status_code == 200
    seen = (await api.get(f"/v1/bookings/{booking_id}", headers=mine)).json()
    assert (seen["booking"]["status"], seen["balanceDueCents"]) == ("cancelled", 0)


async def _invited_booking(api: httpx.AsyncClient, teacher: dict, parent: dict, mine: dict[str, str]) -> str:
    asked = await request_connection(db.db, parent, teacher["userId"], None)
    await accept_request(db.db, teacher, asked["requestId"])
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=4000, methods=["cash"], startTime="18:00", forPlayerId=parent["playerId"])
    [row] = await db.db.query("SELECT id FROM bookings WHERE session_id = ANY($1) AND status = 'invited'", [await _session_ids(lesson["offering"]["id"])])
    return row["id"]


async def test_accept_invite_succeeds(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    parent = await world.player("Pat Parent")
    mine = await on_the_phone(parent)
    booking_id = await _invited_booking(api, teacher, parent, mine)
    accepted = await api.post(f"/v1/bookings/{booking_id}/accept-invite", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"allInSeries": False})
    assert accepted.status_code == 200
    assert accepted.json()["confirmed"] == 1


async def test_decline_invite_succeeds(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    parent = await world.player("Pat Parent")
    mine = await on_the_phone(parent)
    booking_id = await _invited_booking(api, teacher, parent, mine)
    declined = await api.post(f"/v1/bookings/{booking_id}/decline-invite", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"allInSeries": False})
    assert declined.status_code == 200
    seen = (await api.get(f"/v1/bookings/{booking_id}", headers=mine)).json()
    assert seen["booking"]["status"] == "declined"


async def _held_card_booking(api: httpx.AsyncClient) -> tuple[dict[str, str], str]:
    teacher, mine, junior_id, _, provider_id = await _family(api)
    await db.db.query("UPDATE providers SET charges_enabled = true, stripe_account_id = 'acct_test' WHERE id = $1", [provider_id])
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=4000, methods=["card"], startTime="18:00", audience="all")
    made = await api.post(
        "/v1/bookings",
        headers={**mine, "Idempotency-Key": uuid4().hex},
        json={"sessionId": (await _session_ids(lesson["offering"]["id"]))[0], "playerIds": [junior_id], "method": "card"},
    )
    assert made.status_code == 201, made.text[:200]
    return mine, made.json()["booking"]["id"]


async def test_checkout_succeeds(api: httpx.AsyncClient) -> None:
    mine, booking_id = await _held_card_booking(api)
    link = await api.post(f"/v1/bookings/{booking_id}/checkout", headers={**mine, "Idempotency-Key": uuid4().hex})
    assert link.status_code == 200
    assert link.json()["checkoutUrl"]


async def test_pay_balance_succeeds(api: httpx.AsyncClient) -> None:
    teacher, mine, junior_id, _, provider_id = await _family(api)
    await db.db.query("UPDATE providers SET charges_enabled = true, stripe_account_id = 'acct_test' WHERE id = $1", [provider_id])
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=4000, methods=["card", "cash"], startTime="18:00", audience="all")
    booking_id = await _book(api, mine, (await _session_ids(lesson["offering"]["id"]))[0], junior_id)
    link = await api.post(f"/v1/bookings/{booking_id}/pay-balance", headers={**mine, "Idempotency-Key": uuid4().hex})
    assert link.status_code == 200, link.text[:200]
    assert link.json()["checkoutUrl"]


async def test_use_prepaid_succeeds(api: httpx.AsyncClient) -> None:
    teacher, _, _, _, _ = await _family(api)
    assert teacher["providerId"] is not None
    pack = await packages_svc.add_package(
        db.db,
        teacher["providerId"],
        NewPackage.model_validate({"name": "Private pack", "credits": 4, "priceCents": 8000, "kinds": ["private"], "durationMinutes": 60}),
    )
    buyer = await world.player("Prepaid Pat")
    buyer_phone = await on_the_phone(buyer)
    purchase = await buy_package(db.db, buyer["userId"], buyer["displayName"], pack["id"], "cash", None)
    await db.db.query("UPDATE package_purchases SET status = 'active' WHERE id = $1", [purchase["purchase"]["id"]])
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=4000, methods=["cash"], startTime="18:00", audience="all", acceptsCredits=True)
    booking_id = await _book(api, buyer_phone, (await _session_ids(lesson["offering"]["id"]))[0], buyer["playerId"])
    paid = await api.post(f"/v1/bookings/{booking_id}/use-prepaid", headers={**buyer_phone, "Idempotency-Key": uuid4().hex})
    assert paid.status_code == 200, paid.text[:300]
    assert paid.json()["booking"]["paymentStatus"] == "credit"


async def test_change_pay_method_succeeds(api: httpx.AsyncClient) -> None:
    teacher, mine, junior_id, _, provider_id = await _family(api)
    await db.db.query("UPDATE providers SET venmo_handle = 'alex-rivera' WHERE id = $1", [provider_id])
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=4000, methods=["cash", "venmo"], startTime="18:00", audience="all")
    booking_id = await _book(api, mine, (await _session_ids(lesson["offering"]["id"]))[0], junior_id)
    changed = await api.put(f"/v1/bookings/{booking_id}/pay-method", headers=mine, json={"method": "venmo"})
    assert changed.status_code == 200
    assert changed.json()["booking"]["payMethod"] == "venmo"
