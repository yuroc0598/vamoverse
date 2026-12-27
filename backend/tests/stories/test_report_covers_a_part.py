import asyncio
import re

import httpx
import pytest

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.api.test_v1_bookings import _family
from tests.api.test_v1_todo_moves import _new, _verified_coach
from tests.api.test_v1_todo_step1 import _session_id

PRICE = 3000
PART = 750
REST = PRICE - PART


async def _booking(booking_id: str) -> dict:
    [row] = await db.db.query(
        "SELECT status, payment_status, sent_method, sent_cents, COALESCE(balance_due_cents, price_cents) AS owed FROM bookings WHERE id = $1", [booking_id]
    )
    return dict(row)


async def _receipts() -> list[int]:
    rows = await db.db.query(
        "SELECT r.amount_cents AS c FROM outside_receipts r WHERE r.reverses_id IS NULL"
        " AND NOT EXISTS (SELECT 1 FROM outside_receipts x WHERE x.reverses_id = r.id)"
    )
    return sorted(r["c"] for r in rows)


async def _attendance(api: httpx.AsyncClient, coach: dict, booking_id: str, outcome: str) -> httpx.Response:
    return await api.put(f"/v1/coach/bookings/{booking_id}/attendance", headers=_new(coach), json={"outcome": outcome})


async def _started(session_id: str, pct: int = 25) -> None:
    await db.db.query("UPDATE bookings SET no_show_fee_pct = $2 WHERE session_id = $1", [session_id, pct])
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '1 hour', ends_at = now() + interval '1 hour' WHERE id = $1", [session_id])


async def _booked(api: httpx.AsyncClient) -> tuple[dict, dict, str, str]:
    teacher = await _verified_coach()
    await db.db.query("UPDATE providers SET venmo_handle = 'alexrivera', zelle_contact = 'alex@example.com' WHERE id = $1", [teacher["providerId"]])
    coach, phone = await on_the_phone(teacher), await on_the_phone(await world.player("Maya Chen"))
    lesson = await world.lesson(teacher, kind="group", capacity=6, priceCents=PRICE, methods=["venmo", "zelle", "cash"])
    session_id = await _session_id(lesson["offering"]["id"])
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": session_id, "method": "venmo"})
    return coach, phone, session_id, made.json()["booking"]["id"]


async def _reported_fee(api: httpx.AsyncClient, pct: int = 25) -> tuple[dict, dict, str, str]:
    coach, phone, session_id, booking_id = await _booked(api)
    await _started(session_id, pct)
    assert (await _attendance(api, coach, booking_id, "no_show")).is_success
    assert (await api.post(f"/v1/bookings/{booking_id}/mark-sent", headers=_new(phone), json={"method": "venmo"})).is_success
    assert (await _booking(booking_id))["sent_cents"] == PRICE * pct // 100
    return coach, phone, session_id, booking_id


async def _reported_part(api: httpx.AsyncClient, pct: int = 25) -> tuple[dict, dict, str, str]:
    coach, phone, session_id, booking_id = await _reported_fee(api, pct)
    assert (await _attendance(api, coach, booking_id, "attended")).is_success
    now = await _booking(booking_id)
    assert (now["payment_status"], now["owed"], now["sent_cents"]) == ("due", PRICE, PRICE * pct // 100)
    return coach, phone, session_id, booking_id


def _cents(words: str) -> int:
    said = re.search(r"\$(\d+)(?:\.(\d\d))?", words)
    assert said, words
    return int(said[1]) * 100 + int(said[2] or 0)


async def _roster(api: httpx.AsyncClient, coach: dict, session_id: str) -> list[dict]:
    return (await api.get(f"/v1/coach/sessions/{session_id}/roster", headers=coach)).json()["items"]


async def _offer(api: httpx.AsyncClient, coach: dict, session_id: str, ids: set[str], where: str) -> tuple[int, str, dict]:
    if where == "menu":
        [entry] = [e for e in await _roster(api, coach, session_id) if e["bookingId"] in ids]
        claim = entry["sentClaim"]
        body = {"method": claim["method"] if claim else "venmo", "seenCents": entry["owedCents"] + (claim["amountCents"] if claim else 0)}
        return _cents(entry["markPaidConfirm"]), f"/v1/coach/bookings/{entry['bookingId']}/mark-paid", body
    if where == "To do":
        cards = (await api.get("/v1/todo/thread", headers=coach)).json()["open"]
        found = [a for c in cards for a in c["actions"] if a["label"] == "Got it"]
    else:
        rows = (await api.get("/v1/money/ledger", headers=coach)).json()["pending"]
        found = [a for r in rows for a in r["actions"] if a["key"] == "gotIt"]
    [action] = [a for a in found if ids & {str(v) for v in a["input"].values()}]
    words = action["confirm"]["text"] if isinstance(action["confirm"], dict) else action["confirm"]
    return _cents(words), action["request"]["path"], action["request"]["body"]


@pytest.mark.parametrize("where", ["To do", "Money", "menu"])
async def test_one_action_records_exactly_what_it_says(api: httpx.AsyncClient, database: db.Db, where: str) -> None:
    coach, _, session_id, booking_id = await _reported_part(api)
    said, path, body = await _offer(api, coach, session_id, {booking_id}, where)
    assert (said, body["seenCents"]) == (PART, PRICE), "the words name the report, the request carries everything that is open"
    done = await api.post(path, headers=_new(coach), json=body)
    assert done.is_success, done.text
    after = await _booking(booking_id)
    assert (await _receipts(), after["payment_status"], after["owed"], after["sent_cents"]) == ([PART], "due", REST, None)


@pytest.mark.parametrize("who", ["the coach marks it paid", "the family reports it"])
async def test_after_the_answer_the_rest_is_an_ordinary_bill(api: httpx.AsyncClient, database: db.Db, who: str) -> None:
    coach, phone, session_id, booking_id = await _reported_part(api)
    said, path, body = await _offer(api, coach, session_id, {booking_id}, "To do")
    assert (await api.post(path, headers=_new(coach), json=body)).is_success
    assert (said, await _receipts()) == (PART, [PART])
    if who == "the family reports it":
        rows = (await api.get("/v1/money/ledger", headers=phone)).json()["pending"]
        assert [a["key"] for r in rows for a in r["actions"] if booking_id in a["input"].values()], "nothing offers her a way to pay the rest"
        assert (await api.post(f"/v1/bookings/{booking_id}/mark-sent", headers=_new(phone), json={"method": "venmo"})).is_success
        assert (await _booking(booking_id))["sent_cents"] == REST
    said, path, body = await _offer(api, coach, session_id, {booking_id}, "menu")
    assert (said, body["seenCents"]) == (REST, REST)
    assert (await api.post(path, headers=_new(coach), json=body)).is_success
    assert (await _receipts(), (await _booking(booking_id))["payment_status"]) == ([PART, REST], "paid_external")


@pytest.mark.parametrize("pct", [25, 50])
@pytest.mark.parametrize(("one", "two"), [("menu", "menu"), ("To do", "menu"), ("Money", "To do"), ("menu", "Money")])
async def test_two_old_pages_record_the_report_once(api: httpx.AsyncClient, database: db.Db, one: str, two: str, pct: int) -> None:
    coach, _, session_id, booking_id = await _reported_part(api, pct)
    part = PRICE * pct // 100
    first, second = await _offer(api, coach, session_id, {booking_id}, one), await _offer(api, coach, session_id, {booking_id}, two)
    assert (first[0], second[0]) == (part, part)
    assert (await api.post(first[1], headers=_new(coach), json=first[2])).is_success
    late = await api.post(second[1], headers=_new(coach), json=second[2])
    words = "The amount changed to $22.50." if pct == 25 else "The amount changed to $15."
    assert (late.status_code, late.json()["error"]["message"]) == (409, words)
    after = await _booking(booking_id)
    assert (await _receipts(), after["payment_status"], after["owed"]) == ([part], "due", PRICE - part)


async def test_two_taps_at_the_same_moment_record_the_report_once(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _, session_id, booking_id = await _reported_part(api, 50)
    one, two = await _offer(api, coach, session_id, {booking_id}, "Money"), await _offer(api, coach, session_id, {booking_id}, "menu")
    done = await asyncio.gather(*(api.post(path, headers=_new(coach), json=body) for _, path, body in (one, two)))
    assert sorted(d.status_code for d in done) == [200, 409], [d.text[:200] for d in done]
    assert (await _receipts(), (await _booking(booking_id))["owed"]) == ([1500], 1500)


@pytest.mark.parametrize("method", ["zelle", "cash"])
async def test_another_way_to_pay_does_not_answer_the_report(api: httpx.AsyncClient, database: db.Db, method: str) -> None:
    coach, _, session_id, booking_id = await _reported_part(api)
    before = await _booking(booking_id)
    path = f"/v1/coach/bookings/{booking_id}/mark-paid"
    refused = await api.post(path, headers=_new(coach), json={"method": method, "seenCents": PRICE})
    assert (refused.status_code, refused.json()["error"]["details"]["reason"]) == (409, "report_open")
    assert (await _booking(booking_id), await _receipts()) == (before, [])
    said, path, body = await _offer(api, coach, session_id, {booking_id}, "menu")
    assert (await api.post(path, headers=_new(coach), json=body)).is_success
    rest = await api.post(path, headers=_new(coach), json={"method": method, "seenCents": REST})
    assert rest.is_success, rest.text
    assert (said, await _receipts(), (await _booking(booking_id))["payment_status"]) == (PART, [PART, REST], "paid_external")


@pytest.mark.parametrize("state", ["a report for a part", "a part has come in", "a fee that was confirmed"])
async def test_an_app_that_does_not_send_what_it_saw_is_refused(api: httpx.AsyncClient, database: db.Db, state: str) -> None:
    coach, _, session_id, booking_id = await _reported_fee(api)
    if state == "a fee that was confirmed":
        _, path, body = await _offer(api, coach, session_id, {booking_id}, "Money")
        assert (await api.post(path, headers=_new(coach), json=body)).is_success
    assert (await _attendance(api, coach, booking_id, "attended")).is_success
    if state == "a part has come in":
        _, path, body = await _offer(api, coach, session_id, {booking_id}, "Money")
        assert (await api.post(path, headers=_new(coach), json=body)).is_success
    before, came_in = await _booking(booking_id), await _receipts()
    old_app = await api.post(f"/v1/coach/bookings/{booking_id}/mark-paid", headers=_new(coach), json={"method": "venmo"})
    assert old_app.status_code == 409, old_app.text
    assert (await _booking(booking_id), await _receipts()) == (before, came_in)


@pytest.mark.parametrize("sends", [True, False])
@pytest.mark.parametrize("reported", [True, False])
async def test_a_whole_bill_works_as_before(api: httpx.AsyncClient, database: db.Db, reported: bool, sends: bool) -> None:
    coach, phone, session_id, booking_id = await _booked(api)
    if reported:
        assert (await api.post(f"/v1/bookings/{booking_id}/mark-sent", headers=_new(phone), json={"method": "venmo"})).is_success
    said, path, body = await _offer(api, coach, session_id, {booking_id}, "menu")
    assert (said, body["seenCents"]) == (PRICE, PRICE)
    done = await api.post(path, headers=_new(coach), json=body if sends else {"method": "venmo"})
    assert done.is_success, done.text
    assert (await _receipts(), (await _booking(booking_id))["payment_status"]) == ([PRICE], "paid_external")
    again = await api.post(path, headers=_new(coach), json=body)
    assert (again.status_code, await _receipts()) == (409, [PRICE])


async def test_undo_brings_the_report_back(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _, session_id, booking_id = await _reported_part(api)
    before = await _booking(booking_id)
    _, path, body = await _offer(api, coach, session_id, {booking_id}, "Money")
    assert (await api.post(path, headers=_new(coach), json=body)).is_success
    undone = await api.post(f"/v1/coach/bookings/{booking_id}/undo-mark-paid", headers=_new(coach), json={})
    assert undone.is_success, undone.text
    assert (await _booking(booking_id), await _receipts()) == (before, [])
    said, path, body = await _offer(api, coach, session_id, {booking_id}, "Money")
    assert (await api.post(path, headers=_new(coach), json=body)).is_success
    assert (said, await _receipts()) == (PART, [PART])


async def test_a_bill_for_two_children_with_one_part(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, mine, first_id, second_id, provider_id = await _family(api)
    await db.db.query("UPDATE providers SET venmo_handle = 'alexrivera' WHERE id = $1", [provider_id])
    coach = await on_the_phone(teacher)
    lesson = await world.lesson(teacher, kind="group", capacity=4, priceCents=PRICE, methods=["venmo"], startTime="18:00", audience="all")
    session_id = await _session_id(lesson["offering"]["id"])
    made = await api.post("/v1/bookings", headers=_new(mine), json={"sessionId": session_id, "playerIds": [first_id, second_id], "method": "venmo"})
    assert made.is_success, made.text
    order_id = made.json()["order"]["id"]
    ids = {r["player_id"]: r["id"] for r in await db.db.query("SELECT id, player_id FROM bookings WHERE order_id = $1", [order_id])}
    await _started(session_id)
    assert (await _attendance(api, coach, ids[first_id], "no_show")).is_success
    assert (await _attendance(api, coach, ids[second_id], "attended")).is_success
    assert (await api.post(f"/v1/orders/{order_id}/mark-sent", headers=_new(mine), json={"method": "venmo"})).is_success
    assert (await _attendance(api, coach, ids[first_id], "attended")).is_success
    assert [(await _booking(ids[p]))["sent_cents"] for p in (first_id, second_id)] == [PART, PRICE]
    said, path, body = await _offer(api, coach, session_id, {order_id, *ids.values()}, "Money")
    assert (said, body["seenCents"]) == (PART + PRICE, 2 * PRICE), "the words name what gets recorded, the request carries everything that is open"
    done = await api.post(path, headers=_new(coach), json=body)
    assert done.is_success, done.text
    assert await _receipts() == [PART, PRICE]
    assert (await api.post(path, headers=_new(coach), json=body)).status_code == 409, "the same page once more"
    assert await _receipts() == [PART, PRICE]
    one, two = await _booking(ids[first_id]), await _booking(ids[second_id])
    assert (one["payment_status"], one["owed"], two["payment_status"]) == ("due", REST, "paid_external")


async def test_a_fee_already_confirmed_leaves_the_rest_open(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _, session_id, booking_id = await _reported_fee(api)
    said, path, body = await _offer(api, coach, session_id, {booking_id}, "To do")
    assert (await api.post(path, headers=_new(coach), json=body)).is_success
    assert (said, await _receipts()) == (PART, [PART])
    assert (await _attendance(api, coach, booking_id, "attended")).is_success
    came = await _booking(booking_id)
    assert (came["payment_status"], came["owed"], await _receipts()) == ("due", REST, [PART])
    assert (await _attendance(api, coach, booking_id, "no_show")).is_success
    [entry] = await _roster(api, coach, session_id)
    assert (entry["owedCents"], await _receipts()) == (0, [PART]), "absent after all: the fee is paid, nothing is open"


async def test_a_full_report_is_answered_as_today(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _, session_id, booking_id = await _reported_fee(api)
    said, path, body = await _offer(api, coach, session_id, {booking_id}, "Money")
    assert (await api.post(path, headers=_new(coach), json=body)).is_success
    assert (said, await _receipts(), (await _booking(booking_id))["payment_status"]) == (PART, [PART], "paid_external")
