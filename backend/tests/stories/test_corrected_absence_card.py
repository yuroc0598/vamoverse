from typing import Any
from uuid import uuid4

import httpx
import pytest

from app import jobs
from app.core import db
from tests import world
from tests.stories.conftest import keyed
from tests.stories.test_move_requests import _coach, _family, _session_ids
from tests.stories.test_offered_buttons_work import _offered, _press

PRICE = 5500


async def _jobs() -> None:
    for name in ("hourly", "frequent"):
        await jobs.JOBS[name]()


async def _starts(session_id: str, minutes: int) -> None:
    await db.db.query(
        "UPDATE sessions SET starts_at = now() + make_interval(mins => $2), ends_at = now() + make_interval(mins => $2 + 60) WHERE id = $1",
        [session_id, minutes],
    )


async def _booked(api: httpx.AsyncClient, timing: str, fee: int) -> tuple[dict[str, str], dict[str, str], str, str]:
    teacher, coach = await _coach(api)
    lesson = await world.lesson(teacher, kind="group", capacity=6, priceCents=PRICE, methods=["card", "cash"], audience="juniors", startTime="18:00")
    timed = await api.patch(f"/v1/coach/offerings/{lesson['offering']['id']}", headers=keyed(coach), json={"cardTiming": timing})
    assert timed.is_success, timed.text[:300]
    await db.db.query("UPDATE providers SET no_show_fee_pct = $1", [fee])
    session_id = (await _session_ids(lesson["offering"]["id"]))[0]
    _, parent, noah, _ = await _family(api)
    made = await api.post("/v1/bookings", headers=keyed(parent), json={"sessionId": session_id, "playerIds": [noah], "method": "card"})
    assert made.status_code == 201, made.text[:300]
    await _simulate(api, made.json()["checkoutUrl"])
    return coach, parent, session_id, made.json()["booking"]["id"]


async def _simulate(api: httpx.AsyncClient, url: str) -> None:
    done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": url.split("id=")[1].split("&")[0]})
    assert done.is_success, done.text[:300]


async def _mark(api: httpx.AsyncClient, coach: dict[str, str], booking_id: str, outcome: str, **extra: Any) -> httpx.Response:
    headers = {**coach, "Idempotency-Key": uuid4().hex}
    return await api.put(f"/v1/coach/bookings/{booking_id}/attendance", headers=headers, json={"outcome": outcome, **extra})


async def _bill(booking_id: str) -> tuple[str, str]:
    [row] = await db.db.query("SELECT status, payment_status AS p FROM bookings WHERE id = $1", [booking_id])
    return row["status"], row["p"]


async def _charges() -> list[tuple[int, int]]:
    rows = await db.db.query(
        "SELECT amount_cents AS n, GREATEST(refunded_cents, refund_requested_cents) AS back FROM payments"
        " WHERE purpose <> 'card_setup' AND status IN ('succeeded', 'partially_refunded', 'refunded') ORDER BY created_at, id"
    )
    return [(row["n"], row["back"]) for row in rows]


async def _nothing_open(api: httpx.AsyncClient, parent: dict[str, str]) -> bool:
    return (await api.get("/v1/money/ledger", headers=parent)).json()["pending"] == [] and await _offered(api, parent, "pay", "tryAgain") == []


@pytest.mark.parametrize("extra", [{}, {"waiveFee": True}])
@pytest.mark.parametrize("fee", [0, 50, 100])
@pytest.mark.parametrize("timing", ["after_session", "day_before"])
async def test_corrected_before_the_card_was_charged(api: httpx.AsyncClient, database: db.Db, timing: str, fee: int, extra: dict[str, bool]) -> None:
    coach, parent, session_id, booking_id = await _booked(api, timing, fee)
    await _starts(session_id, -70)
    assert (await _mark(api, coach, booking_id, "no_show", **extra)).is_success
    assert (await _mark(api, coach, booking_id, "attended")).is_success
    assert await _bill(booking_id) == ("attended", "paid")
    assert await _charges() == [(PRICE, 0)]
    await _starts(session_id, -400)
    for _ in range(2):
        await _jobs()
    assert await _charges() == [(PRICE, 0)]
    assert await _nothing_open(api, parent)


async def test_corrected_while_the_refund_is_still_waiting(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, parent, session_id, booking_id = await _booked(api, "day_before", 50)
    await _starts(session_id, 240)
    await _jobs()
    assert (await _bill(booking_id), await _charges()) == (("confirmed", "paid"), [(PRICE, 0)])
    await _starts(session_id, -70)
    [payment] = await db.db.query("SELECT id FROM payments WHERE status = 'succeeded' AND purpose = 'booking'")
    await db.db.query("UPDATE bookings SET status = 'no_show' WHERE id = $1", [booking_id])
    await db.db.query("UPDATE payments SET refund_requested_cents = 2750 WHERE id = $1", [payment["id"]])
    await db.db.query("INSERT INTO booking_no_show_refunds (booking_id, payment_id, cents, fee_cents) VALUES ($1, $2, 2750, 0)", [booking_id, payment["id"]])
    assert (await _mark(api, coach, booking_id, "attended")).is_success
    assert (await _bill(booking_id), await _charges()) == (("attended", "paid"), [(PRICE, 0)])
    assert await _nothing_open(api, parent)


@pytest.mark.parametrize("charged", ["the day before", "when they came"])
async def test_a_correction_never_asks_for_money_that_went_back(api: httpx.AsyncClient, database: db.Db, charged: str) -> None:
    coach, parent, session_id, booking_id = await _booked(api, "day_before" if charged == "the day before" else "after_session", 50)
    if charged == "the day before":
        await _starts(session_id, 240)
        await _jobs()
    await _starts(session_id, -70)
    if charged == "when they came":
        assert (await _mark(api, coach, booking_id, "attended")).is_success
    assert await _charges() == [(PRICE, 0)]
    assert (await _mark(api, coach, booking_id, "no_show")).is_success
    assert await _charges() == [(PRICE, 2750)]
    late = await _mark(api, coach, booking_id, "attended")
    assert late.status_code == 409, late.text[:300]
    assert late.json()["error"]["message"] == "$27.50 already went back to Dave’s card."
    assert (await _bill(booking_id), await _charges()) == (("no_show", "paid"), [(PRICE, 2750)])
    assert await _nothing_open(api, parent)


async def test_a_fee_paid_by_card_can_not_be_corrected_away(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, parent, session_id, booking_id = await _booked(api, "after_session", 50)
    await _starts(session_id, -400)
    assert (await _mark(api, coach, booking_id, "no_show")).is_success
    [(_, pay)] = [found for found in await _offered(api, parent, "pay") if "pay-balance" in found[1]["request"]["path"]][:1]
    await _simulate(api, (await _press(api, parent, pay)).json()["checkoutUrl"])
    assert (await _bill(booking_id), await _charges()) == (("no_show", "paid"), [(2750, 0)])
    late = await _mark(api, coach, booking_id, "attended")
    assert late.status_code == 409, late.text[:300]
    assert "$27.50 no-show fee was already charged" in late.json()["error"]["message"]
    assert (await _bill(booking_id), await _charges()) == (("no_show", "paid"), [(2750, 0)])


@pytest.mark.parametrize(("timing", "minutes"), [("after_session", -400), ("day_before", -70)])
async def test_a_whole_price_fee_is_paid_by_card(api: httpx.AsyncClient, database: db.Db, timing: str, minutes: int) -> None:
    coach, parent, session_id, booking_id = await _booked(api, timing, 100)
    await _starts(session_id, minutes)
    assert (await _mark(api, coach, booking_id, "no_show")).is_success
    pays = [action for _, action in await _offered(api, parent, "pay")]
    assert len(pays) == 2
    for pay in pays:
        page = await _press(api, parent, pay)
        assert page.status_code == 200, page.text[:300]
    await _simulate(api, page.json()["checkoutUrl"])
    assert (await _bill(booking_id), await _charges()) == (("no_show", "paid"), [(PRICE, 0)])


@pytest.mark.parametrize(("timing", "minutes"), [("after_session", -190), ("day_before", -10)])
async def test_a_charge_that_is_due_is_not_asked_for(api: httpx.AsyncClient, database: db.Db, timing: str, minutes: int) -> None:
    _, parent, session_id, booking_id = await _booked(api, timing, 50)
    await _starts(session_id, minutes)
    assert await _offered(api, parent, "pay", "tryAgain") == []
    [row] = (await api.get("/v1/money/ledger", headers=parent)).json()["pending"]
    assert row["chargeAt"]
    await _jobs()
    assert (await _bill(booking_id))[1] == "paid"
    assert await _charges() == [(PRICE, 0)]
