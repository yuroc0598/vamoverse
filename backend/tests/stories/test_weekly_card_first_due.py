import re
from datetime import date
from typing import Any
from uuid import uuid4

import httpx
import pytest

from app.core import db
from app.domains.bookings.service.settling import charge_day_before
from app.domains.settlement.service.settlement import run_effects
from tests import world
from tests.api.people import on_the_phone


async def _coach_who_charges_early() -> Any:
    teacher = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET stripe_account_id = 'acct_test_weekly_due', charges_enabled = true, safety_status = 'verified',"
        " cancel_window_hours = 72, late_cancel_fee_pct = 50 WHERE id = $1",
        [teacher["providerId"]],
    )
    return teacher


async def _weekly(teacher: Any, **changes: Any) -> list[Any]:
    start = date.fromisoformat(world.in_days(2))
    made = await world.lesson(
        teacher,
        **{
            "priceCents": 9000,
            "methods": ["card"],
            "startDate": start.isoformat(),
            "startTime": "18:00",
            "repeatWeekdays": [(start.weekday() + 1) % 7],
            **changes,
        },
    )
    return await db.db.query(
        "SELECT id, starts_at FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at LIMIT 3", [made["offering"]["id"]]
    )


async def _card_page(api: httpx.AsyncClient, url: str) -> None:
    payment = re.search(r"id=(pay_[0-9a-f]+)", url)
    assert payment is not None
    done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment.group(1)})
    assert done.is_success, done.text[:300]
    await run_effects(db.db, await charge_day_before(db.db))


@pytest.mark.parametrize("kind", ["private", "group"])
async def test_a_family_books_weekly_when_the_first_lesson_is_due(api: httpx.AsyncClient, database: db.Db, kind: str) -> None:
    rows = await _weekly(await _coach_who_charges_early(), kind=kind, capacity=1 if kind == "private" else 8, audience="all")
    assert len(rows) == 3
    parent = await world.player("Dave Kim")
    child = await world.junior(parent, "Noah", 2013)
    family = await on_the_phone(parent)
    made = await api.post(
        "/v1/bookings",
        headers={**family, "Idempotency-Key": uuid4().hex},
        json={"sessionId": rows[0]["id"], "playerIds": [child["id"]], "method": "card", "repeat": {"untilDate": rows[2]["starts_at"].date().isoformat()}},
    )
    assert made.status_code == 201, made.text[:400]
    body = made.json()
    assert body["checkoutUrl"]
    await _card_page(api, body["checkoutUrl"])
    booked = await db.db.query("SELECT id, status, payment_status, session_id FROM bookings WHERE player_id = $1", [child["id"]])
    assert sorted(b["session_id"] for b in booked) == sorted(r["id"] for r in rows)
    assert {b["status"] for b in booked} == {"confirmed"}
    paid = {b["session_id"]: b["payment_status"] for b in booked}
    assert (paid[rows[0]["id"]], paid[rows[1]["id"]], paid[rows[2]["id"]]) == ("paid", "due", "due")
    charged = await db.db.query("SELECT amount_cents FROM payments WHERE purpose = 'booking' AND status = 'succeeded'", [])
    assert [c["amount_cents"] for c in charged] == [9000]


async def test_two_children_book_weekly_when_the_first_lesson_is_due(api: httpx.AsyncClient, database: db.Db) -> None:
    rows = await _weekly(await _coach_who_charges_early(), kind="group", capacity=8, audience="all")
    parent = await world.player("Dave Kim")
    children = [await world.junior(parent, "Noah", 2013), await world.junior(parent, "Leo", 2017)]
    family = await on_the_phone(parent)
    made = await api.post(
        "/v1/bookings",
        headers={**family, "Idempotency-Key": uuid4().hex},
        json={
            "sessionId": rows[0]["id"],
            "playerIds": [c["id"] for c in children],
            "method": "card",
            "repeat": {"untilDate": rows[2]["starts_at"].date().isoformat()},
        },
    )
    assert made.status_code == 201, made.text[:400]
    await _card_page(api, made.json()["checkoutUrl"])
    booked = await db.db.query("SELECT status, payment_status, session_id FROM bookings WHERE player_id = ANY($1::text[])", [[c["id"] for c in children]])
    assert len(booked) == 6
    assert {b["status"] for b in booked} == {"confirmed"}
    assert sorted(b["payment_status"] for b in booked if b["session_id"] == rows[0]["id"]) == ["paid", "paid"]
    assert {b["payment_status"] for b in booked if b["session_id"] != rows[0]["id"]} == {"due"}


async def test_a_single_lesson_that_is_due_is_charged_on_the_card_page(api: httpx.AsyncClient, database: db.Db) -> None:
    rows = await _weekly(await _coach_who_charges_early(), kind="private", capacity=1, cardTiming="day_before")
    person = await world.player("Maya Chen")
    player = await on_the_phone(person)
    made = await world.booked(person, rows[0]["id"], method="card")
    page = await api.post(f"/v1/bookings/{made['booking']['id']}/checkout", headers={**player, "Idempotency-Key": uuid4().hex}, json={})
    [payment] = await db.db.query("SELECT purpose, amount_cents FROM payments WHERE booking_id = $1", [made["booking"]["id"]])
    assert (payment["purpose"], payment["amount_cents"]) == ("booking", 9000)
    await _card_page(api, page.json()["checkoutUrl"])
    [booking] = await db.db.query("SELECT status, payment_status FROM bookings WHERE id = $1", [made["booking"]["id"]])
    assert (booking["status"], booking["payment_status"]) == ("confirmed", "paid")
