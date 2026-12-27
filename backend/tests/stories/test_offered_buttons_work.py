from datetime import timedelta
from typing import Any

import httpx
import pytest

from app.core import clock, db
from tests import world
from tests.api.test_v1_todo_moves import _new
from tests.stories.conftest import keyed
from tests.stories.test_camp_whole_fee import _camp, _coach, _family, _order_signup
from tests.stories.test_move_requests import _ask, _paid_class, _preview, _session_ids
from tests.stories.test_move_requests import _coach as _class_coach
from tests.stories.test_move_requests import _family as _class_family
from tests.stories.test_part_then_changes import _attendance, _part_answered_rest_reported
from tests.stories.test_pay_after_the_lesson import _booked


async def _offered(api: httpx.AsyncClient, who: dict[str, str], *keys: str) -> list[tuple[str, dict[str, Any]]]:
    thread = (await api.get("/v1/todo/thread", headers=who)).json()["open"]
    money = (await api.get("/v1/money/ledger", headers=who)).json()["pending"]
    return [(card["title"], a) for card in [*thread, *money] for a in card["actions"] if a["key"] in keys and a["request"]]


async def _press(api: httpx.AsyncClient, who: dict[str, str], action: dict[str, Any]) -> httpx.Response:
    asked = action["request"]
    return await api.request(asked["method"], asked["path"], headers=_new(who), json=asked["body"])


async def _two_held(api: httpx.AsyncClient) -> tuple[dict[str, str], str, str]:
    coach = await _coach(api)
    parent, noah, leo = await _family(api)
    event_id, option_id = await _camp(api, coach, 30, 33, methods=["card", "venmo"])
    first, second = await _order_signup(api, parent, event_id, option_id, noah, leo, method="card")
    held = await db.db.query("SELECT status FROM event_registrations WHERE id = ANY($1)", [[first, second]])
    assert [row["status"] for row in held] == ["held", "held"]
    return parent, first, second


async def _pages() -> list[int]:
    return [row["n"] for row in await db.db.query("SELECT amount_cents AS n FROM payments WHERE status = 'pending' ORDER BY id")]


async def test_a_held_bill_for_two_pays_from_todo(api: httpx.AsyncClient) -> None:
    parent, _, _ = await _two_held(api)
    pays = [a for title, a in await _offered(api, parent, "pay") if title == "Pay for Winter Junior Camp (Noah and Leo)"]
    assert len(pays) == 1
    page = await _press(api, parent, pays[0])
    assert page.status_code == 200, page.text[:300]
    assert page.json()["checkoutUrl"]
    assert await _pages() == [15000, 15000]


async def test_a_held_bill_pays_for_the_one_who_stayed(api: httpx.AsyncClient) -> None:
    parent, first, second = await _two_held(api)
    gone = await api.post(f"/v1/registrations/{first}/cancel", headers=keyed(parent), json={})
    assert gone.is_success, gone.text[:300]
    [left] = await db.db.query("SELECT split_part(player_name, ' ', 1) AS name FROM event_registrations WHERE id = $1", [second])
    [(title, pay)] = [(title, a) for title, a in await _offered(api, parent, "pay") if title.startswith("Pay for")]
    assert title == f"Pay for {left['name']}’s Winter Junior Camp"
    [card] = (await api.get("/v1/todo/thread", headers=parent)).json()["open"]
    [row] = (await api.get("/v1/money/ledger", headers=parent)).json()["pending"]
    assert await _paid_to_the_end(api, parent, pay) == [15000]
    [paid] = await db.db.query("SELECT amount_cents + processing_fee_cents AS n FROM payments WHERE status = 'succeeded'")
    assert (card["amount"]["cents"], abs(row["amountCents"])) == (paid["n"], paid["n"])


async def _paid_to_the_end(api: httpx.AsyncClient, parent: dict[str, str], pay: dict[str, Any]) -> list[int]:
    page = await _press(api, parent, pay)
    assert page.status_code == 200, page.text[:300]
    payment = page.json()["checkoutUrl"].split("id=")[1].split("&")[0]
    done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert done.is_success, done.text[:300]
    return [row["n"] for row in await db.db.query("SELECT amount_cents AS n FROM payments WHERE status = 'succeeded' ORDER BY id")]


async def _held_class(api: httpx.AsyncClient) -> tuple[dict[str, str], str, str]:
    teacher, _ = await _class_coach(api)
    lesson = await world.lesson(teacher, kind="group", capacity=6, priceCents=5500, methods=["card"], audience="juniors", startTime="18:00")
    [session_id, *_] = await _session_ids(lesson["offering"]["id"])
    _, parent, noah, leo = await _class_family(api)
    made = await api.post("/v1/bookings", headers=keyed(parent), json={"sessionId": session_id, "playerIds": [noah, leo], "method": "card"})
    assert made.status_code == 201, made.text[:300]
    [first, second] = [row["id"] for row in await db.db.query("SELECT id FROM bookings ORDER BY order_position")]
    return parent, first, second


async def test_a_held_class_bill_for_two_pays_from_todo(api: httpx.AsyncClient) -> None:
    parent, _, _ = await _held_class(api)
    [pay] = [a for title, a in await _offered(api, parent, "pay") if title == "Pay for Clinic (Noah and Leo)"]
    assert await _paid_to_the_end(api, parent, pay) == [5500, 5500]


async def test_a_child_who_stays_in_a_held_class_can_still_be_paid(api: httpx.AsyncClient) -> None:
    parent, first, second = await _held_class(api)
    gone = await api.post(f"/v1/bookings/{first}/cancel", headers=keyed(parent), json={"reasonKey": "sick"})
    assert gone.is_success, gone.text[:300]
    [pay] = [a for title, a in await _offered(api, parent, "pay") if title in ("Pay for Noah’s Clinic", "Pay for Leo’s Clinic")]
    assert await _paid_to_the_end(api, parent, pay) == [5500]
    kept = await db.db.query("SELECT id, status, payment_status FROM bookings ORDER BY order_position")
    assert [tuple(row.values()) for row in kept] == [(first, "cancelled", "none"), (second, "confirmed", "paid")]


async def test_a_held_bill_that_ran_out_says_so(api: httpx.AsyncClient) -> None:
    parent, first, second = await _two_held(api)
    [pay] = [a for title, a in await _offered(api, parent, "pay") if title.startswith("Pay for")]
    past = clock.business_now() - timedelta(minutes=1)
    await db.db.query("UPDATE event_registrations SET hold_expires_at = $2 WHERE id = ANY($1)", [[first, second], past])
    late = await _press(api, parent, pay)
    assert (late.status_code, late.json()["error"]["message"]) == (409, "The last spot was just taken. Nothing was booked or charged."), late.text[:300]
    assert not [title for title, _ in await _offered(api, parent, "pay") if title.startswith("Pay for")]


async def test_ok_names_only_the_child_who_still_answers(api: httpx.AsyncClient) -> None:
    _, coach, _, parent, session_id, noah, leo, _ = await _paid_class(api)
    change = (await _ask(api, coach, session_id, await _preview(api, coach, session_id))).json()["card"]["changeId"]
    asked = (await api.get(f"/v1/move-requests/{change}", headers=parent)).json()
    no = await api.post(
        f"/v1/move-requests/{change}/answers", headers=keyed(parent), json={"version": asked["version"], "answers": [{"playerId": noah, "choice": "no"}]}
    )
    assert no.status_code == 200, no.text[:300]
    seen = (await api.get(f"/v1/coach/move-requests/{change}", headers=coach)).json()
    moved = await api.post(
        f"/v1/coach/move-requests/{change}/move-now",
        headers=keyed(coach),
        json={"version": seen["version"], "seenAnswered": seen["counts"]["accepted"] + seen["counts"]["declined"]},
    )
    assert moved.status_code == 200, moved.text[:300]
    [(title, ok)] = await _offered(api, parent, "ok")
    assert (title, ok["request"]["body"]["playerIds"]) == ("Clinic for Leo", [leo])
    thread = (await api.get("/v1/todo/thread", headers=parent)).json()["open"]
    [cant] = [a["path"] for card in thread for a in card["actions"] if a["key"] == "cant"]
    assert f"player={leo}" in cant
    done = await _press(api, parent, ok)
    assert done.status_code == 200, done.text[:300]
    assert await _offered(api, parent, "ok", "cant") == []


async def test_a_cancelled_report_offers_no_reminder(api: httpx.AsyncClient) -> None:
    coach, parent, session_id, [booking_id] = await _booked(api)
    await db.db.query("UPDATE sessions SET starts_at = now() + interval '6 days', ends_at = now() + interval '6 days 1 hour' WHERE id = $1", [session_id])
    sent = await api.post(f"/v1/bookings/{booking_id}/mark-sent", headers=keyed(parent), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]
    before = [a["key"] for _, a in await _offered(api, coach, "remind", "yes", "gotIt")]
    assert before.count("remind") == 2
    gone = await api.post(f"/v1/bookings/{booking_id}/cancel", headers=keyed(parent), json={"reasonKey": "sick"})
    assert gone.is_success, gone.text[:300]
    after = await _offered(api, coach, "remind", "yes", "gotIt")
    assert sorted(a["key"] for _, a in after) == ["gotIt", "yes"]
    assert all("so $30 has to go back next." in (a["confirm"] if isinstance(a["confirm"], str) else a["confirm"]["text"]) for _, a in after)


async def test_the_question_about_a_removed_child_says_what_goes_back(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah, leo = await _family(api)
    event_id, option_id = await _camp(api, coach, 30, 33, methods=["card", "venmo"])
    first, _ = await _order_signup(api, parent, event_id, option_id, noah, leo, method="venmo")
    [order] = await db.db.query("SELECT order_id AS id FROM event_registrations WHERE id = $1", [first])
    assert (await api.post(f"/v1/orders/{order['id']}/mark-sent", headers=keyed(parent), json={"method": "venmo"})).is_success
    gone = await api.post(f"/v1/registrations/{first}/cancel", headers=keyed(parent), json={})
    assert gone.is_success, gone.text[:300]
    said = [a["confirm"]["text"] for _, a in await _offered(api, coach, "yes") if "/checks/" in a["request"]["path"]]
    assert len(said) == 1
    assert said[0].startswith("Received $150 from Pat by Venmo for ")
    assert said[0].endswith("’s Winter Junior Camp? The booking was cancelled, so $150 has to go back next.")


@pytest.mark.parametrize(("pct", "back"), [(25, "$22.50"), (50, "$15")])
async def test_the_question_after_a_no_show_says_what_goes_back(api: httpx.AsyncClient, database: db.Db, pct: int, back: str) -> None:
    coach, _, booking_id = await _part_answered_rest_reported(api, pct)
    assert (await _attendance(api, coach, booking_id, "no_show")).is_success
    [question] = [a["confirm"]["text"] for _, a in await _offered(api, coach, "yes")]
    assert question.startswith(f"Received {back} from Maya by Venmo for the lesson on ")
    assert question.endswith(f"? Maya didn’t show up, so {back} has to go back next.")


async def _reported(api: httpx.AsyncClient, kind: str, kids: int) -> tuple[dict[str, str], str, list[str], int]:
    if kind == "class":
        coach, parent, _, ids = await _booked(api, kids)
        table, each = "bookings", 3000
        pages = [f"/v1/coach/bookings/{i}/mark-paid" for i in ids]
        [place] = await db.db.query("SELECT id FROM offerings")
        edit = f"/v1/coach/offerings/{place['id']}"
    else:
        coach = await _coach(api)
        parent, noah, leo = await _family(api)
        event_id, option_id = await _camp(api, coach, 30, 33, methods=["card", "venmo"])
        entries = [{"playerId": child, "optionId": option_id} for child in (noah, leo)[:kids]]
        made = await api.post(f"/v1/events/{event_id}/registrations", headers=keyed(parent), json={"entries": entries, "photoConsent": True, "method": "venmo"})
        assert made.status_code == 201, made.text[:300]
        ids = [r["id"] for r in made.json()["registrations"]]
        table, each = "event_registrations", 15000
        pages = [f"/v1/host/registrations/{i}/mark-paid" for i in ids]
        edit = f"/v1/host/events/{event_id}"
    [order] = await db.db.query(f"SELECT DISTINCT order_id AS id FROM {table}")
    alone = f"/v1/bookings/{ids[0]}" if kind == "class" else f"/v1/registrations/{ids[0]}"
    told = await api.post(f"{f'/v1/orders/{order["id"]}' if order['id'] else alone}/mark-sent", headers=keyed(parent), json={"method": "venmo"})
    assert told.is_success, told.text[:300]
    changed = await api.patch(edit, headers=keyed(coach), json={"methods": ["card"]})
    assert changed.is_success, changed.text[:300]
    return coach, table, pages, each


async def _received() -> list[tuple[int, str]]:
    return [(r["n"], r["m"]) for r in await db.db.query("SELECT amount_cents AS n, method AS m FROM outside_receipts ORDER BY id")]


@pytest.mark.parametrize("where", ["To do", "Money", "list"])
@pytest.mark.parametrize("kids", [1, 2])
@pytest.mark.parametrize("kind", ["class", "camp"])
async def test_a_report_is_confirmed_after_a_switch_to_card_only(api: httpx.AsyncClient, kind: str, kids: int, where: str) -> None:
    coach, table, pages, each = await _reported(api, kind, kids)
    if where == "list":
        done = [await api.post(page, headers=_new(coach), json={"method": "venmo"}) for page in pages]
    else:
        [ask] = [a for _, a in await _offered(api, coach, "yes" if where == "To do" else "gotIt")]
        done = [await _press(api, coach, ask)]
    assert [d.status_code for d in done] == [200] * len(done), [d.text[:200] for d in done]
    assert await _received() == [(each, "venmo")] * kids
    paid = await db.db.query(f"SELECT DISTINCT payment_status AS p FROM {table}")
    assert [row["p"] for row in paid] == ["paid_external"]


async def test_without_a_report_card_only_stays_card_only(api: httpx.AsyncClient) -> None:
    coach, parent, _, [booking_id] = await _booked(api)
    [place] = await db.db.query("SELECT id FROM offerings")
    changed = await api.patch(f"/v1/coach/offerings/{place['id']}", headers=keyed(coach), json={"methods": ["card"]})
    assert changed.is_success, changed.text[:300]
    refused = await api.post(f"/v1/coach/bookings/{booking_id}/mark-paid", headers=_new(coach), json={"method": "venmo"})
    assert (refused.status_code, refused.json()["error"]["details"]["reason"]) == (400, "card_only")
    assert await _offered(api, coach, "yes", "gotIt") == []
    assert await _offered(api, parent, "iPaid") == []
    assert len(await _offered(api, parent, "pay")) == 1
