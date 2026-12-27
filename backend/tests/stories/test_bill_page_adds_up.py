from typing import Any

import httpx
import pytest

from app.core import db
from tests import world
from tests.stories.conftest import keyed
from tests.stories.test_camp_day_by_day import _cancel, _world
from tests.stories.test_got_it_shown_amount import PRICE, _finished, _over
from tests.stories.test_move_requests import _coach, _family, _session_ids


async def _bill(api: httpx.AsyncClient, who: dict[str, str], order_id: str) -> dict[str, Any]:
    page = await api.get(f"/v1/orders/{order_id}/payment", headers=who)
    assert page.status_code == 200, page.text[:300]
    return page.json()


def _rows(page: dict[str, Any]) -> list[tuple[str, int]]:
    billed = [line for line in page["lines"] if line["billed"]]
    return [(line["playersText"], line["lateFeeCents"] if line["lateBilled"] else line["amountCents"]) for line in billed]


async def _order_id(table: str) -> str:
    [order] = await db.db.query(f"SELECT DISTINCT order_id AS id FROM {table}")
    return order["id"]


async def test_a_late_day_stands_on_the_open_camp_bill(api: httpx.AsyncClient, database: db.Db) -> None:
    at = await _world(api, "open")
    assert await _cancel(api, at, "0") == 3750
    page = await _bill(api, at["parent"], await _order_id("event_registrations"))
    assert page["leftToPayCents"] == 26250
    assert _rows(page) == [("Noah", 7500), ("Noah", 7500), ("Leo", 3750), ("Leo", 7500)]


@pytest.mark.parametrize("paid", ["open", "reported"])
async def test_the_camp_page_shows_the_amount_of_its_row(api: httpx.AsyncClient, database: db.Db, paid: str) -> None:
    at = await _world(api, paid)
    await _cancel(api, at, "all")
    order_id = await _order_id("event_registrations")
    rows = (await api.get("/v1/money/ledger", headers=at["parent"])).json()["pending"]
    whole = [row for row in rows if row["ref"] == order_id]
    page = await _bill(api, at["parent"], order_id)
    assert [abs(row["amountCents"]) for row in whole] in ([], [page["leftToPayCents"]])


async def test_a_camp_that_is_off_shows_what_was_paid(api: httpx.AsyncClient, database: db.Db) -> None:
    at = await _world(api, "received", first_in=30)
    order_id = await _order_id("event_registrations")
    for day in at["days"]:
        off = await api.post(f"/v1/host/events/{at['event']}/days/{day}/cancel", headers=keyed(at["coach"]), json={"reason": "rain"})
        assert off.is_success, off.text[:300]
        page = await _bill(api, at["parent"], order_id)
        assert (page["status"], page["amountCents"], _rows(page)) == ("paid", 30000, [("Noah", 7500), ("Noah", 7500), ("Leo", 7500), ("Leo", 7500)])


async def _class_of_two(api: httpx.AsyncClient) -> tuple[dict[str, str], dict[str, str], str, list[str]]:
    teacher, coach = await _coach(api)
    await db.db.query("UPDATE providers SET venmo_handle = 'alexcoach', late_cancel_fee_pct = 50, no_show_fee_pct = 50, cancel_window_hours = 24")
    wish = {"kind": "group", "capacity": 6, "priceCents": 3000, "methods": ["card", "venmo", "cash"], "audience": "juniors", "startTime": "18:00"}
    lesson = await world.lesson(teacher, **wish)
    session_id = (await _session_ids(lesson["offering"]["id"]))[0]
    _, parent, noah, leo = await _family(api)
    made = await api.post("/v1/bookings", headers=keyed(parent), json={"sessionId": session_id, "playerIds": [noah, leo], "method": "venmo"})
    assert made.status_code == 201, made.text[:300]
    return coach, parent, session_id, [row["id"] for row in await db.db.query("SELECT id FROM bookings ORDER BY player_name DESC")]


async def _missed(api: httpx.AsyncClient, coach: dict[str, str], parent: dict[str, str], session_id: str, booking_id: str, how: str) -> None:
    if how == "cancelled late":
        await db.db.query("UPDATE sessions SET starts_at = now() + interval '5 hours', ends_at = now() + interval '6 hours' WHERE id = $1", [session_id])
        done = await api.post(f"/v1/bookings/{booking_id}/cancel", headers=keyed(parent), json={"reasonKey": "sick"})
    else:
        await _over(session_id)
        done = await api.put(f"/v1/coach/bookings/{booking_id}/attendance", headers=keyed(coach), json={"outcome": "no_show"})
    assert done.is_success, done.text[:300]


@pytest.mark.parametrize("how", ["cancelled late", "didn't come"])
async def test_a_class_bill_with_a_fee_adds_up_open_and_paid(api: httpx.AsyncClient, database: db.Db, how: str) -> None:
    coach, parent, session_id, [_noah, leo] = await _class_of_two(api)
    order_id = await _order_id("bookings")
    await _missed(api, coach, parent, session_id, leo, how)
    page = await _bill(api, parent, order_id)
    assert (page["leftToPayCents"], sum(cents for _, cents in _rows(page))) == (4500, 4500)
    paid = await api.post(f"/v1/orders/{order_id}/mark-paid", headers=keyed(coach), json={"method": "cash"})
    assert paid.is_success, paid.text[:300]
    for who in (parent, coach):
        [row] = [r for month in (await api.get("/v1/money/ledger", headers=who)).json()["completed"] for r in month["rows"]]
        page = await _bill(api, who, order_id)
        assert (row["ref"], abs(row["amountCents"]), page["amountCents"], page["status"]) == (order_id, 4500, 4500, "paid")
        assert _rows(page) == [("Noah", 3000), ("Leo", 1500)]


async def test_a_date_cancelled_after_paying_stays_on_the_receipt(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, parent, _, [_noah, leo] = await _class_of_two(api)
    order_id = await _order_id("bookings")
    paid = await api.post(f"/v1/orders/{order_id}/mark-paid", headers=keyed(coach), json={"method": "venmo"})
    assert paid.is_success, paid.text[:300]
    gone = await api.post(f"/v1/bookings/{leo}/cancel", headers=keyed(parent), json={"reasonKey": "sick"})
    assert gone.is_success, gone.text[:300]
    page = await _bill(api, parent, order_id)
    assert (page["amountCents"], _rows(page)) == (6000, [("Noah", 3000), ("Leo", 3000)])
    assert [line["cancelled"] for line in page["lines"]] == [False, True]


@pytest.mark.parametrize("timing", ["at_booking", "day_before", "after_session"])
@pytest.mark.parametrize("over", [False, True])
async def test_a_card_lesson_recorded_without_a_way_opens_everywhere(api: httpx.AsyncClient, database: db.Db, over: bool, timing: str) -> None:
    coach, family, session_id, booking_id, player_id = await _finished(api)
    await db.db.query("UPDATE bookings SET pay_method = 'card', card_timing = $2 WHERE id = $1", [booking_id, timing])
    if over:
        await _over(session_id)
    done = await api.post(f"/v1/coach/bookings/{booking_id}/mark-paid", headers=keyed(coach), json={"method": None, "seenCents": PRICE, "gotItCents": PRICE})
    assert done.is_success, done.text[:300]
    for who in (family, coach):
        for path in (f"/v1/bookings/{booking_id}", "/v1/money/ledger", "/v1/todo", "/v1/todo/thread?includeDone=true", f"/v1/sessions/{session_id}"):
            shown = await api.get(path, headers=who)
            assert shown.status_code == 200, (path, shown.text[:200])
    record = await api.get(f"/v1/sessions/{session_id}/players/{player_id}", headers=coach)
    assert record.status_code == 200, record.text[:200]
