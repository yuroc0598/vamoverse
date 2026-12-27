import re

import httpx
import pytest

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.api.test_v1_todo_moves import _new
from tests.api.test_v1_todo_step1 import _session_id
from tests.stories.test_report_covers_a_part import PRICE, _attendance, _booking, _receipts

Bookings = tuple[dict, dict, str, list[str]]


async def _coach_with_cards(api: httpx.AsyncClient) -> tuple[dict, dict]:
    teacher = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET venmo_handle = 'alexrivera', safety_status = 'verified', no_show_fee_pct = 25 WHERE id = $1", [teacher["providerId"]]
    )
    coach = await on_the_phone(teacher)
    connected = await api.post("/v1/coach/payouts/connect", headers=_new(coach), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text)
    assert provider
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider[1]})
    return teacher, coach


async def _started(session_id: str) -> None:
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '1 hour', ends_at = now() + interval '1 hour' WHERE id = $1", [session_id])


async def _booked(api: httpx.AsyncClient, children: int = 0, kind: str = "group") -> Bookings:
    teacher, coach = await _coach_with_cards(api)
    parent = await world.player("Dave Kim")
    phone = await on_the_phone(parent)
    ids = [(await world.junior(parent, name, 2015))["id"] for name in ("Noah Kim", "Leo Kim", "Mia Kim")[:children]]
    if ids:
        await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [ids])
    lesson = await world.lesson(teacher, kind=kind, capacity=1 if kind == "private" else 6, priceCents=PRICE, methods=["venmo", "card"], audience="all")
    session_id = await _session_id(lesson["offering"]["id"])
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": session_id, "method": "venmo", **({"playerIds": ids} if ids else {})})
    assert made.is_success, made.text
    rows = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 ORDER BY player_name", [session_id])
    return coach, phone, session_id, [r["id"] for r in rows]


async def _opened(api: httpx.AsyncClient, phone: dict, where: str, booking_id: str) -> httpx.Response:
    if where == "Money":
        rows = (await api.get("/v1/money/ledger", headers=phone)).json()["pending"]
        pay = next(a["request"] for r in rows for a in r["actions"] if a["key"] in ("pay", "tryAgain"))
        return await api.request(pay["method"], pay["path"], headers=_new(phone), json=pay["body"])
    if where == "the lesson's page":
        return await api.post(f"/v1/bookings/{booking_id}/pay-balance", headers=_new(phone), json={})
    [card] = [c for c in (await api.get("/v1/todo/thread", headers=phone)).json()["open"] if c["title"].startswith("Pay for")]
    link = next(a["path"] for a in card["actions"] if a["label"] == "Pay")
    found = re.fullmatch(r"/b/(bkg_[0-9a-f]+)\?t=(.+)", link)
    assert found, link
    return await api.post(f"/v1/bookings/{found[1]}/pay-balance", headers=_new({**phone, "X-Link-Token": found[2]}), json={})


async def _paid_by_card(api: httpx.AsyncClient, phone: dict, ids: list[str], where: str = "Money") -> list[tuple[int, int]]:
    opened = await _opened(api, phone, where, ids[0])
    assert opened.is_success, opened.text
    checkout = re.search(r"id=(pay_[0-9a-f]+)", opened.json()["checkoutUrl"])
    assert checkout
    assert (await api.post("/api/dev/simulate", json={"action": "checkout", "id": checkout[1]})).is_success
    paid = await db.db.query("SELECT amount_cents AS a, processing_fee_cents AS f FROM payments WHERE booking_id = ANY($1) AND status = 'succeeded'", [ids])
    return sorted((r["a"], r["f"]) for r in paid)


WAYS = ["Money", "To do and its link", "the lesson's page"]


@pytest.mark.parametrize("where", WAYS)
@pytest.mark.parametrize("kind", ["group", "private"])
async def test_a_card_works_once_they_came(api: httpx.AsyncClient, database: db.Db, kind: str, where: str) -> None:
    coach, phone, session_id, [booking_id] = await _booked(api, kind=kind)
    await _started(session_id)
    assert (await _attendance(api, coach, booking_id, "attended")).is_success
    assert await _paid_by_card(api, phone, [booking_id], where) == [(PRICE, 121)]
    after = await _booking(booking_id)
    assert (after["status"], after["payment_status"]) == ("attended", "paid")
    assert (await api.get("/v1/money/ledger", headers=phone)).json()["pending"] == []


async def test_a_declined_card_can_be_paid_after_the_lesson(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, phone, session_id, [booking_id] = await _booked(api)
    await _started(session_id)
    assert (await _attendance(api, coach, booking_id, "attended")).is_success
    await db.db.query("UPDATE bookings SET pay_method = 'card', card_timing = 'after_session', payment_status = 'failed' WHERE id = $1", [booking_id])
    assert await _paid_by_card(api, phone, [booking_id]) == [(PRICE, 121)]
    assert (await _booking(booking_id))["payment_status"] == "paid"


async def test_the_rest_of_a_part_can_go_on_the_card(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, phone, session_id, [booking_id] = await _booked(api)
    await _started(session_id)
    assert (await _attendance(api, coach, booking_id, "no_show")).is_success
    assert (await api.post(f"/v1/bookings/{booking_id}/mark-sent", headers=_new(phone), json={"method": "venmo"})).is_success
    assert (await _attendance(api, coach, booking_id, "attended")).is_success
    path = f"/v1/coach/bookings/{booking_id}/mark-paid"
    assert (await api.post(path, headers=_new(coach), json={"method": "venmo", "seenCents": PRICE})).is_success
    assert await _paid_by_card(api, phone, [booking_id]) == [(2250, 99)]
    assert (await _receipts(), (await _booking(booking_id))["payment_status"]) == ([750], "paid")


@pytest.mark.parametrize("where", WAYS)
@pytest.mark.parametrize(("second", "sums"), [("attended", [(PRICE, 105), (PRICE, 106)]), ("no_show", [(750, 28), (PRICE, 115)])])
async def test_a_bill_for_two_goes_on_one_card(api: httpx.AsyncClient, database: db.Db, second: str, sums: list[tuple[int, int]], where: str) -> None:
    coach, phone, session_id, ids = await _booked(api, 2)
    await _started(session_id)
    for booking_id, outcome in zip(ids, ("attended", second), strict=True):
        assert (await _attendance(api, coach, booking_id, outcome)).is_success
    assert await _paid_by_card(api, phone, ids, where) == sums
    assert [(await _booking(b))["payment_status"] for b in ids] == ["paid", "paid"]


@pytest.mark.parametrize("third", ["cancelled", "paid"])
@pytest.mark.parametrize("came", [False, True])
async def test_two_of_three_children_still_owe(api: httpx.AsyncClient, database: db.Db, third: str, came: bool) -> None:
    coach, phone, session_id, ids = await _booked(api, 3)
    if third == "cancelled":
        assert (await api.post(f"/v1/bookings/{ids[2]}/cancel", headers=_new(phone), json={"reasonKey": "sick"})).is_success
    if came:
        await _started(session_id)
        for booking_id in ids[: 2 if third == "cancelled" else 3]:
            assert (await _attendance(api, coach, booking_id, "attended")).is_success
    if third == "paid":
        path = f"/v1/coach/bookings/{ids[2]}/mark-paid"
        assert (await api.post(path, headers=_new(coach), json={"method": "venmo", "seenCents": PRICE})).is_success
    assert await _paid_by_card(api, phone, ids[:2]) == [(PRICE, 105), (PRICE, 106)]
    assert [(await _booking(b))["payment_status"] for b in ids[:2]] == ["paid", "paid"]
