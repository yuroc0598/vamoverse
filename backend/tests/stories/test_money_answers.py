import re
from collections.abc import Iterator

import httpx
import pytest

from app.core import db, text
from app.shared import wording
from tests import world
from tests.api.people import on_the_phone
from tests.api.test_v1_todo_moves import _new
from tests.stories.test_fee_cardpay import _camp, _coach, _family, _order_signup
from tests.stories.test_pay_after_the_lesson import _booked, _paid_by_card, _started
from tests.stories.test_report_covers_a_part import PRICE, _attendance, _booking, _receipts


async def _rows(api: httpx.AsyncClient, who: dict) -> list[dict]:
    return (await api.get("/v1/money/ledger", headers=who)).json()["pending"]


async def _pressed(api: httpx.AsyncClient, who: dict, key: str) -> None:
    offered = [a for r in await _rows(api, who) for a in r["actions"] if a["key"] == key]
    assert offered, f"nobody offers {key}"
    for action in offered:
        ask = action["request"]
        body = {**ask["body"], **({"method": action["methods"][0]} if action.get("methods") else {})}
        done = await api.request(ask["method"], ask["path"], headers=_new(who), json=body)
        assert done.is_success, f"{key}: {done.text}"


async def _left_late(api: httpx.AsyncClient, children: int) -> tuple[dict, dict, list[str]]:
    coach, phone, session_id, ids = await _booked(api, children)
    await db.db.query("UPDATE bookings SET late_cancel_fee_pct = 25, cancel_window_hours = 24 WHERE session_id = $1", [session_id])
    await db.db.query("UPDATE sessions SET starts_at = now() + interval '3 hours', ends_at = now() + interval '4 hours' WHERE id = $1", [session_id])
    for booking_id in ids:
        assert (await api.post(f"/v1/bookings/{booking_id}/cancel", headers=_new(phone), json={"reasonKey": "sick"})).is_success
    return coach, phone, ids


@pytest.mark.parametrize("children", [1, 2])
async def test_a_reported_late_fee_can_be_answered_in_money(api: httpx.AsyncClient, database: db.Db, children: int) -> None:
    coach, phone, ids = await _left_late(api, children)
    await _pressed(api, phone, "iPaid")
    await _pressed(api, coach, "notReceived")
    assert (await _receipts(), sum(r["amountCents"] for r in await _rows(api, phone))) == ([], -750 * children), "she owes it again"
    await _pressed(api, phone, "iPaid")
    await _pressed(api, coach, "gotIt")
    assert (await _receipts(), await _rows(api, coach), await _rows(api, phone)) == ([750] * children, [], [])
    assert {(await _booking(b))["payment_status"] for b in ids} == {"paid_external"}


@pytest.mark.parametrize("way", ["card", "venmo"])
async def test_a_payment_that_never_came_leaves_the_no_show_fee_open(api: httpx.AsyncClient, database: db.Db, way: str) -> None:
    coach, phone, session_id, [booking_id] = await _booked(api)
    await _pressed(api, phone, "iPaid")
    await _started(session_id)
    assert (await _attendance(api, coach, booking_id, "no_show")).is_success
    assert (await api.post("/v1/coach/money/claim-answers", headers=_new(coach), json={"bookingId": booking_id, "got": False})).is_success
    now = await _booking(booking_id)
    assert (now["payment_status"], now["owed"], await _receipts()) == ("due", 750, [])
    assert [r["amountCents"] for r in await _rows(api, coach)] == [750]
    if way == "card":
        assert await _paid_by_card(api, phone, [booking_id]) == [(750, 54)]
    else:
        await _pressed(api, phone, "iPaid")
        await _pressed(api, coach, "gotIt")
        assert await _receipts() == [750]
    assert (await _rows(api, coach), await _rows(api, phone)) == ([], [])


async def test_nothing_is_open_when_there_is_no_fee(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, phone, session_id, [booking_id] = await _booked(api)
    await db.db.query("UPDATE bookings SET no_show_fee_pct = 0 WHERE id = $1", [booking_id])
    await _pressed(api, phone, "iPaid")
    await _started(session_id)
    assert (await _attendance(api, coach, booking_id, "no_show")).is_success
    assert (await api.post("/v1/coach/money/claim-answers", headers=_new(coach), json={"bookingId": booking_id, "got": False})).is_success
    assert ((await _booking(booking_id))["payment_status"], await _rows(api, phone), await _rows(api, coach)) == ("waived", [], [])


async def _money_now() -> list[tuple]:
    rows = await db.db.query(
        "SELECT id, payment_status, sent_cents FROM bookings UNION ALL SELECT id, payment_status, sent_cents FROM event_registrations"
        " UNION ALL SELECT id, method, amount_cents FROM outside_receipts UNION ALL SELECT id, method, claim_cents FROM claim_checks ORDER BY 1"
    )
    return [tuple(r.values()) for r in rows]


@pytest.mark.parametrize("got", [True, False])
@pytest.mark.parametrize("kind", ["class", "camp"])
async def test_only_the_coach_who_is_owed_can_answer(api: httpx.AsyncClient, database: db.Db, kind: str, got: bool) -> None:
    if kind == "class":
        coach, phone, _, ids = await _booked(api, 2)
        [order] = await db.db.query("SELECT DISTINCT order_id AS id FROM bookings")
    else:
        coach = await _coach(api)
        phone, noah_id, leo_id = await _family(api)
        event_id, option_id = await _camp(api, coach, 5, 8)
        ids = list(await _order_signup(api, phone, event_id, option_id, noah_id, leo_id))
        [order] = await db.db.query("SELECT DISTINCT order_id AS id FROM event_registrations")
    await _pressed(api, phone, "iPaid")
    before = await _money_now()
    another = await on_the_phone(await world.coach("Olga Other"))
    for target in ({"orderId": order["id"]}, {"bookingId" if kind == "class" else "registrationId": ids[0]}):
        asked = await api.post("/v1/coach/money/claim-answers", headers=_new(another), json={**target, "got": got})
        assert (asked.status_code, await _money_now()) == (404, before), asked.text
    await _pressed(api, coach, "gotIt")


async def test_nobody_confirms_the_own_payment(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _, session_id, _ = await _booked(api)
    parent = await world.coach("Pat Parent")
    phone = await on_the_phone(parent)
    ids = [(await world.junior(parent, name, 2015))["id"] for name in ("Noah Kim", "Leo Kim")]
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [ids])
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": session_id, "method": "venmo", "playerIds": ids})
    order_id = made.json()["order"]["id"]
    assert (await api.post(f"/v1/orders/{order_id}/mark-sent", headers=_new(phone), json={"method": "venmo"})).is_success
    before = await _money_now()
    own = await api.post("/v1/coach/money/claim-answers", headers=_new(phone), json={"orderId": order_id, "got": True})
    assert (own.status_code, await _money_now()) == (404, before), own.text
    assert [r["amountCents"] for r in await _rows(api, coach) if r["state"] == "sent"] == [2 * PRICE]


def _sentences(value: object) -> Iterator[str]:
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict | list | tuple):
        for inner in value.values() if isinstance(value, dict) else value:
            yield from _sentences(inner)


def test_every_sentence_can_be_filled_completely() -> None:
    all_of_them = [s for name, value in vars(wording).items() if name.isupper() for s in _sentences(value)]
    assert len(all_of_them) > 1000
    left = [s for s in all_of_them if re.search(r"\{\w+\}", text.fill(s, **dict.fromkeys(re.findall(r"\{(\w+)\}", s), "x")))]
    assert not left
