import httpx
import pytest

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.api.test_v1_bookings import _family
from tests.api.test_v1_todo_moves import _new
from tests.api.test_v1_todo_step1 import _session_id
from tests.stories.test_report_covers_a_part import PRICE, _attendance, _booking, _offer, _receipts, _reported_part, _roster, _started


async def _part_answered(api: httpx.AsyncClient, pct: int) -> tuple[dict, dict, str, str]:
    coach, phone, session_id, booking_id = await _reported_part(api, pct)
    _, path, body = await _offer(api, coach, session_id, {booking_id}, "Money")
    assert (await api.post(path, headers=_new(coach), json=body)).is_success
    return coach, phone, session_id, booking_id


async def _part_answered_rest_reported(api: httpx.AsyncClient, pct: int) -> tuple[dict, str, str]:
    coach, phone, session_id, booking_id = await _part_answered(api, pct)
    assert (await api.post(f"/v1/bookings/{booking_id}/mark-sent", headers=_new(phone), json={"method": "venmo"})).is_success
    now = await _booking(booking_id)
    assert (await _receipts(), now["sent_cents"]) == ([PRICE * pct // 100], PRICE - PRICE * pct // 100)
    return coach, session_id, booking_id


async def _goes_back(booking_id: str) -> int:
    [back] = await db.db.query("SELECT COALESCE(sum(amount_cents), 0)::int AS cents FROM refunds_due WHERE booking_id = $1", [booking_id])
    return back["cents"]


async def _answer(api: httpx.AsyncClient, coach: dict, came: bool) -> None:
    [card] = [c for c in (await api.get("/v1/todo/thread", headers=coach)).json()["open"] if c["id"].startswith("check:")]
    answer = next(a for a in card["actions"] if (a["label"] == "Got it") is came)
    done = await api.request(answer["request"]["method"], answer["request"]["path"], headers=_new(coach), json=answer["request"]["body"])
    assert done.is_success, done.text


async def _said_absent() -> str:
    [told] = await db.db.query("SELECT body FROM notifications WHERE kind = 'booking.no_show' ORDER BY created_at DESC LIMIT 1")
    return told["body"].split("M. ", 1)[1]


@pytest.mark.parametrize("came", [True, False])
@pytest.mark.parametrize("pct", [25, 50])
async def test_absent_after_all_keeps_only_the_fee(api: httpx.AsyncClient, database: db.Db, pct: int, came: bool) -> None:
    coach, _, booking_id = await _part_answered_rest_reported(api, pct)
    fee = PRICE * pct // 100
    assert (await _attendance(api, coach, booking_id, "no_show")).is_success
    await _answer(api, coach, came)
    assert sum(await _receipts()) - await _goes_back(booking_id) == fee, f"in {await _receipts()}, goes back {await _goes_back(booking_id)}, the fee is {fee}"
    assert (await _booking(booking_id))["payment_status"] == "paid_external"


@pytest.mark.parametrize(("pct", "fee", "rest"), [(25, "$7.50", "$22.50"), (50, "$15", "$15")])
async def test_every_sentence_names_what_goes_back(api: httpx.AsyncClient, database: db.Db, pct: int, fee: str, rest: str) -> None:
    coach, session_id, booking_id = await _part_answered_rest_reported(api, pct)
    [entry] = await _roster(api, coach, session_id)
    assert f"you keep {fee} and send {rest} back by Venmo" in entry["noShowConfirm"]
    [player] = (await api.get(f"/v1/coach/sessions/{session_id}/attendance", headers=coach)).json()["players"]
    assert player["ifAbsent"]["text"] == f"Maya reported {rest}. If it arrived, you send {rest} back."
    assert (await _attendance(api, coach, booking_id, "no_show")).is_success
    assert (await _said_absent()).endswith(
        f"No-show fee: {fee}. If {(await _said_absent()).split('If ')[1].split()[0]} got the {rest}, {rest} comes back by Venmo."
    )


async def test_absent_after_the_part_owes_nothing_more(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _, session_id, booking_id = await _part_answered(api, 25)
    [entry] = await _roster(api, coach, session_id)
    assert "you keep the full $7.50" in entry["noShowConfirm"]
    assert (await _attendance(api, coach, booking_id, "no_show")).is_success
    assert (await _booking(booking_id))["payment_status"] == "paid_external"
    assert (await _said_absent(), await _receipts(), await _goes_back(booking_id)) == ("No-show fee: $7.50, covered by what you paid.", [750], 0)


async def test_a_fee_of_everything_keeps_everything(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _, _, booking_id = await _part_answered(api, 100)
    assert (await _attendance(api, coach, booking_id, "no_show")).is_success
    assert (await _receipts(), await _goes_back(booking_id), (await _booking(booking_id))["payment_status"]) == ([PRICE], 0, "paid_external")


async def test_there_and_back_again_leaves_the_same_open(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _, booking_id = await _part_answered_rest_reported(api, 25)
    before = await _booking(booking_id)
    assert (await _attendance(api, coach, booking_id, "no_show")).is_success
    assert (await _attendance(api, coach, booking_id, "attended")).is_success
    assert (await _booking(booking_id), await _receipts()) == (before, [750])


async def test_undo_never_drops_a_newer_report(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _, booking_id = await _part_answered_rest_reported(api, 25)
    before = await _booking(booking_id)
    undone = await api.post(f"/v1/coach/bookings/{booking_id}/undo-mark-paid", headers=_new(coach), json={})
    assert undone.status_code == 409, f"her report of the rest became {(await _booking(booking_id))['sent_cents']}"
    assert undone.json()["error"]["message"] == "Something else happened to this money since, so it can’t be undone."
    assert (await _booking(booking_id), await _receipts()) == (before, [750])


async def _bill_for_two(api: httpx.AsyncClient, parts: int) -> tuple[dict, str, str, dict[str, str]]:
    teacher, mine, first_id, second_id, provider_id = await _family(api)
    await db.db.query("UPDATE providers SET venmo_handle = 'alexrivera' WHERE id = $1", [provider_id])
    coach = await on_the_phone(teacher)
    lesson = await world.lesson(teacher, kind="group", capacity=4, priceCents=PRICE, methods=["venmo"], startTime="18:00", audience="all")
    session_id = await _session_id(lesson["offering"]["id"])
    made = await api.post("/v1/bookings", headers=_new(mine), json={"sessionId": session_id, "playerIds": [first_id, second_id], "method": "venmo"})
    order_id = made.json()["order"]["id"]
    ids = {r["player_id"]: r["id"] for r in await db.db.query("SELECT id, player_id FROM bookings WHERE order_id = $1", [order_id])}
    ids = {"first": ids[first_id], "second": ids[second_id]}
    await _started(session_id)
    absent = [ids["first"], ids["second"]][:parts]
    for booking_id in ids.values():
        assert (await _attendance(api, coach, booking_id, "no_show" if booking_id in absent else "attended")).is_success
    assert (await api.post(f"/v1/orders/{order_id}/mark-sent", headers=_new(mine), json={"method": "venmo"})).is_success
    for booking_id in absent:
        assert (await _attendance(api, coach, booking_id, "attended")).is_success
    return coach, session_id, order_id, ids


@pytest.mark.parametrize("parts", [1, 2])
@pytest.mark.parametrize("sends", [True, False])
async def test_a_bill_never_records_twice(api: httpx.AsyncClient, database: db.Db, parts: int, sends: bool) -> None:
    coach, session_id, order_id, ids = await _bill_for_two(api, parts)
    said, path, body = await _offer(api, coach, session_id, {order_id, *ids.values()}, "Money")
    came_in = [750, 750] if parts == 2 else [750, PRICE]
    assert (said, body["seenCents"]) == (sum(came_in), 2 * PRICE)
    wish = body if sends else {k: v for k, v in body.items() if k != "seenCents"}
    assert (await api.post(path, headers=_new(coach), json=wish)).is_success
    assert await _receipts() == came_in
    second = await api.post(path, headers=_new(coach), json=wish)
    assert (second.status_code, await _receipts()) == (409, came_in)


async def test_undo_of_one_child_leaves_the_other(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, session_id, order_id, ids = await _bill_for_two(api, 1)
    _, path, body = await _offer(api, coach, session_id, {order_id, *ids.values()}, "Money")
    assert (await api.post(path, headers=_new(coach), json=body)).is_success
    assert await _receipts() == [750, PRICE]
    undone = await api.post(f"/v1/coach/bookings/{ids['first']}/undo-mark-paid", headers=_new(coach), json={})
    assert undone.is_success, undone.text
    assert (await _receipts(), (await _booking(ids["first"]))["sent_cents"], (await _booking(ids["second"]))["payment_status"]) == (
        [PRICE],
        750,
        "paid_external",
    )
