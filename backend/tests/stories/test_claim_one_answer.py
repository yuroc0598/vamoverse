import asyncio
import re
from datetime import date, timedelta
from typing import Any

import httpx
import pytest

from app.core import db
from app.domains.payments.service import claim_checks
from app.shared.events_format import event_days_label
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _coach(api: httpx.AsyncClient) -> dict[str, str]:
    coach_actor = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET venmo_handle = 'coachvenmo', zelle_contact = 'coach@example.com', safety_status = 'verified' WHERE id = $1",
        [coach_actor["providerId"]],
    )
    headers = await on_the_phone(coach_actor)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(headers), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    return headers


async def _family(api: httpx.AsyncClient) -> tuple[dict[str, str], str, str]:
    parent = await world.player("Pat Parent")
    first = await world.junior(parent, "Noah Kim", 2015)
    second = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[first["id"], second["id"]]])
    return await on_the_phone(parent), first["id"], second["id"]


def _in(days: int) -> str:
    return (date.today() + timedelta(days=days)).isoformat()


def _weekday(days: int) -> int:
    return (date.today() + timedelta(days=days)).isoweekday() % 7


async def _camp(
    api: httpx.AsyncClient,
    coach: dict[str, str],
    first_in: int,
    second_in: int,
    *,
    price: int = 15000,
    methods: list[str] | None = None,
) -> tuple[str, str]:
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Winter Junior Camp",
            "audience": "all",
            "capacity": 20,
            "schedule": {
                "startDate": _in(first_in),
                "endDate": _in(second_in),
                "startTime": "09:00",
                "endTime": "12:00",
                "weekdays": [_weekday(first_in), _weekday(second_in)],
            },
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": methods or ["card", "venmo"],
            "pricing": {"mode": "full", "priceCents": price},
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))
    assert published.is_success, published.text[:200]
    return event_id, created.json()["options"][0]["id"]


async def _order_signup(
    api: httpx.AsyncClient, parent: dict[str, str], event_id: str, option_id: str, noah_id: str, leo_id: str, method: str = "venmo"
) -> tuple[str, str]:
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={
            "entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}],
            "photoConsent": True,
            "method": method,
        },
    )
    assert made.status_code == 201, made.text[:300]
    [noah, leo] = made.json()["registrations"]
    return noah["id"], leo["id"]


async def _reported_order(api: httpx.AsyncClient) -> tuple[dict[str, str], dict[str, str], str, str, str, str]:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8, methods=["card", "venmo", "zelle"])
    noah, leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id)
    [order_row] = await db.db.query("SELECT order_id AS id FROM event_registrations WHERE id = $1", [noah])
    sent = await api.post(f"/v1/orders/{order_row['id']}/mark-sent", headers=keyed(parent), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]
    return coach, parent, event_id, order_row["id"], noah, leo


async def _drop_first_day(api: httpx.AsyncClient, coach: dict[str, str], event_id: str) -> None:
    [day] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id LIMIT 1", [event_id])
    dropped = await api.post(f"/v1/host/events/{event_id}/days/{day['id']}/cancel", headers=keyed(coach), json={"reason": "Rain"})
    assert dropped.is_success, dropped.text[:300]


async def _open_checks(order_id: str) -> list[dict]:
    return await db.db.query(
        "SELECT c.id FROM claim_checks c JOIN event_registrations r ON r.id = c.registration_id WHERE r.order_id = $1 AND c.answered_at IS NULL ORDER BY c.id",
        [order_id],
    )


async def _reg_money(reg_id: str) -> tuple[str, int]:
    [row] = await db.db.query("SELECT payment_status AS pay, paid_external_cents AS got FROM event_registrations WHERE id = $1", [reg_id])
    return row["pay"], row["got"]


async def _backs(reg_id: str) -> list[int]:
    rows = await db.db.query("SELECT amount_cents AS n FROM refunds_due WHERE registration_id = $1 ORDER BY amount_cents", [reg_id])
    return [row["n"] for row in rows]


async def _todo_kinds(api: httpx.AsyncClient, coach: dict[str, str]) -> set[str]:
    todo = await api.get("/v1/coach/todo", headers=keyed(coach))
    assert todo.status_code == 200, todo.text[:200]
    body = todo.json()
    return {row["kind"] for row in body["rows"]} if body else set()


async def test_roster_got_it_answers_open_question(api: httpx.AsyncClient) -> None:
    coach, _parent, _event, order_id, noah, leo = await _reported_order(api)
    await _drop_first_day(api, coach, _event)
    assert len(await _open_checks(order_id)) == 2
    got = await api.post(f"/v1/host/registrations/{noah}/mark-paid", headers=keyed(coach), json={})
    assert got.is_success, got.text[:300]
    assert "$75" in got.json()["message"]
    assert (await _reg_money(noah), await _backs(noah)) == (("paid_external", 7500), [7500])
    assert (await _reg_money(leo), await _backs(leo)) == (("due", 0), [])
    assert len(await _open_checks(order_id)) == 1
    assert "claim" in await _todo_kinds(api, coach)
    assert (await api.post(f"/v1/host/registrations/{leo}/mark-paid", headers=keyed(coach), json={})).is_success
    assert (await _reg_money(leo), await _backs(leo)) == (("paid_external", 7500), [7500])
    assert await _open_checks(order_id) == []
    assert "claim" not in await _todo_kinds(api, coach)


async def test_money_first_then_the_same_answer_changes_nothing(api: httpx.AsyncClient) -> None:
    coach, _parent, _event, order_id, noah, leo = await _reported_order(api)
    await _drop_first_day(api, coach, _event)
    first = await api.post("/v1/coach/money/claim-answers", headers=keyed(coach), json={"orderId": order_id, "got": True})
    assert first.is_success, first.text[:300]
    second = await api.post(f"/v1/host/registrations/{noah}/mark-paid", headers=keyed(coach), json={})
    assert (second.status_code, second.json()["message"]) == (200, "Already answered."), second.text[:300]
    for other in ({"seenCents": 9900}, {"method": "zelle"}):
        old = await api.post(f"/v1/host/registrations/{noah}/mark-paid", headers=keyed(coach), json=other)
        assert old.status_code == 409, old.text[:300]
    assert await _reg_money(noah) == ("paid_external", 7500)
    assert await _reg_money(leo) == ("paid_external", 7500)
    assert await _backs(noah) == [7500]
    assert await _backs(leo) == [7500]
    assert await _open_checks(order_id) == []


async def test_roster_one_child_after_the_other(api: httpx.AsyncClient) -> None:
    coach, _parent, _event, _order_id, noah, leo = await _reported_order(api)
    await _drop_first_day(api, coach, _event)
    first = await api.post(f"/v1/host/registrations/{noah}/mark-paid", headers=keyed(coach), json={})
    assert first.is_success, first.text[:300]
    assert await _reg_money(leo) == ("due", 0)
    second = await api.post(f"/v1/host/registrations/{leo}/mark-paid", headers=keyed(coach), json={})
    assert second.is_success, second.text[:300]
    assert await _reg_money(noah) == ("paid_external", 7500)
    assert await _reg_money(leo) == ("paid_external", 7500)
    assert await _backs(noah) == [7500]
    assert await _backs(leo) == [7500]


@pytest.mark.parametrize("same_child", [True, False])
@pytest.mark.parametrize("noah_first", [True, False])
async def test_two_devices_at_once_settle_once(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch, noah_first: bool, same_child: bool) -> None:
    coach, _parent, _event, order_id, noah, leo = await _reported_order(api)
    await _drop_first_day(api, coach, _event)
    ahead = noah if noah_first else leo
    behind = ahead if same_child else (leo if noah_first else noah)
    inside, go_on = asyncio.Event(), asyncio.Event()
    real = claim_checks.record_receipt

    async def held(t: db.Db, **receipt: Any) -> Any:
        if not inside.is_set():
            inside.set()
            await go_on.wait()
        return await real(t, **receipt)

    monkeypatch.setattr(claim_checks, "record_receipt", held)
    first = asyncio.create_task(api.post(f"/v1/host/registrations/{ahead}/mark-paid", headers=keyed(coach), json={}))
    await inside.wait()
    second = asyncio.create_task(api.post(f"/v1/host/registrations/{behind}/mark-paid", headers=keyed(coach), json={}))
    done, _ = await asyncio.wait({second}, timeout=0.5)
    assert not done, "the second one waits for the first"
    go_on.set()
    for answer in (await first, await second):
        assert answer.status_code == 200, answer.text[:300]
    for child in {ahead, behind}:
        assert (await _reg_money(child), await _backs(child)) == (("paid_external", 7500), [7500])
    assert len(await _open_checks(order_id)) == (1 if same_child else 0)
    told = await db.db.query("SELECT 1 FROM notifications WHERE kind = 'payment.received'")
    assert len(told) == len({ahead, behind})


async def test_order_route_answers_too(api: httpx.AsyncClient) -> None:
    coach, _parent, _event, order_id, noah, leo = await _reported_order(api)
    await _drop_first_day(api, coach, _event)
    paid = await api.post(f"/v1/orders/{order_id}/mark-paid", headers=keyed(coach), json={})
    assert paid.is_success, paid.text[:300]
    assert await _reg_money(noah) == ("paid_external", 7500)
    assert await _reg_money(leo) == ("paid_external", 7500)
    assert await _backs(noah) == [7500]
    assert await _backs(leo) == [7500]
    assert await _open_checks(order_id) == []
    assert "claim" not in await _todo_kinds(api, coach)


async def test_picked_method_counts_on_answer(api: httpx.AsyncClient) -> None:
    coach, _parent, _event, _order_id, noah, _leo = await _reported_order(api)
    await _drop_first_day(api, coach, _event)
    got = await api.post(f"/v1/host/registrations/{noah}/mark-paid", headers=keyed(coach), json={"method": "zelle"})
    assert got.is_success, got.text[:300]
    [row] = await db.db.query("SELECT amount_cents AS n, method FROM outside_receipts WHERE registration_id = $1 ORDER BY received_at DESC LIMIT 1", [noah])
    assert (row["n"], row["method"]) == (15000, "zelle")
    assert await _backs(noah) == [7500]


async def test_not_received_denies_with_open_question(api: httpx.AsyncClient) -> None:
    coach, _parent, _event, order_id, noah, leo = await _reported_order(api)
    await _drop_first_day(api, coach, _event)
    denied = await api.post("/v1/coach/money/claim-answers", headers=keyed(coach), json={"orderId": order_id, "got": False})
    assert denied.is_success, denied.text[:300]
    assert await _reg_money(noah) == ("due", 0)
    assert await _reg_money(leo) == ("due", 0)
    assert await _backs(noah) == []
    assert await _open_checks(order_id) == []
    assert "claim" not in await _todo_kinds(api, coach)


async def test_lesson_page_got_it_answers_late_cancel(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET venmo_handle = 'coachvenmo', safety_status = 'verified', cancel_window_hours = 72, late_cancel_fee_pct = 50 WHERE id = $1",
        [teacher["providerId"]],
    )
    coach = await on_the_phone(teacher)
    person = await world.player("Maya Reyes")
    family = await on_the_phone(person)
    group = await world.lesson(teacher, priceCents=9000, methods=["venmo"], audience="all")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    booking = await world.booked(person, session["id"])
    bid = booking["booking"]["id"]
    sent = await api.post(f"/v1/bookings/{bid}/mark-sent", headers=keyed(family), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    cancelled = await api.post(f"/v1/bookings/{bid}/cancel", headers=keyed(family), json={})
    assert cancelled.is_success, cancelled.text[:300]
    [check] = await db.db.query("SELECT claim_cents AS claim, back_cents AS back FROM claim_checks WHERE booking_id = $1 AND answered_at IS NULL", [bid])
    assert (check["claim"], check["back"]) == (9000, 4500)
    got = await api.post(f"/v1/coach/bookings/{bid}/mark-paid", headers=keyed(coach), json={})
    assert got.is_success, got.text[:300]
    assert "$45" in got.json()["message"]
    [receipt] = await db.db.query("SELECT amount_cents AS n, method FROM outside_receipts WHERE booking_id = $1", [bid])
    assert (receipt["n"], receipt["method"]) == (9000, "venmo")
    [refund] = await db.db.query("SELECT amount_cents AS n FROM refunds_due WHERE booking_id = $1", [bid])
    assert refund["n"] == 4500
    open_rows = await db.db.query("SELECT id FROM claim_checks WHERE booking_id = $1 AND answered_at IS NULL", [bid])
    assert open_rows == []
    again = await api.post(f"/v1/coach/bookings/{bid}/mark-paid", headers=keyed(coach), json={})
    assert again.status_code == 409, again.text[:300]


async def test_solo_signup_got_it_answers(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, _leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    [reg] = made.json()["registrations"]
    [row] = await db.db.query("SELECT order_id AS oid FROM event_registrations WHERE id = $1", [reg["id"]])
    assert row["oid"] is None
    sent = await api.post(f"/v1/registrations/{reg['id']}/mark-sent", headers=keyed(parent), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]
    await _drop_first_day(api, coach, event_id)
    open_rows = await db.db.query("SELECT id FROM claim_checks WHERE registration_id = $1 AND answered_at IS NULL", [reg["id"]])
    assert len(open_rows) == 1
    got = await api.post(f"/v1/host/registrations/{reg['id']}/mark-paid", headers=keyed(coach), json={})
    assert got.is_success, got.text[:300]
    assert "$75" in got.json()["message"]
    assert await _reg_money(reg["id"]) == ("paid_external", 7500)
    assert await _backs(reg["id"]) == [7500]
    open_rows = await db.db.query("SELECT id FROM claim_checks WHERE registration_id = $1 AND answered_at IS NULL", [reg["id"]])
    assert open_rows == []


async def test_claim_card_names_all_children_and_days(api: httpx.AsyncClient) -> None:
    coach, _, _, _, _, _ = await _reported_order(api)
    todo = await api.get("/v1/todo", headers=coach)
    assert todo.status_code == 200, todo.text[:200]
    [card] = [row for row in todo.json()["cards"] if row["kind"] == "claim"]
    assert any(f"for {names}’s Winter Junior Camp on " in card["text"] for names in ("Noah and Leo", "Leo and Noah")), card["text"]
    assert " and " in card["text"].rsplit(" on ", 1)[1], card["text"]


async def test_claim_confirm_names_children_and_days(api: httpx.AsyncClient) -> None:
    coach, _, _, _, _, _ = await _reported_order(api)
    todo = await api.get("/v1/todo", headers=coach)
    [card] = [row for row in todo.json()["cards"] if row["kind"] == "claim"]
    [confirm] = [a["confirm"]["text"] for a in card["actions"] if a["key"] == "yes"]
    names = "(Leo and Noah), " if "(Leo and Noah), " in confirm else "(Noah and Leo), "
    assert confirm.startswith(f"Received $300 from Pat by Venmo for Winter Junior Camp {names}"), confirm
    days = confirm.split(names, 1)[1].rstrip("?")
    assert " and " in days, confirm


async def test_cancelled_day_keeps_one_claim_row(api: httpx.AsyncClient) -> None:
    coach, _, event_id, _, _, _ = await _reported_order(api)
    await _drop_first_day(api, coach, event_id)
    todo = await api.get("/v1/todo", headers=coach)
    kinds = [row["kind"] for row in todo.json()["cards"]]
    assert kinds.count("claim") == 1, kinds
    assert "claim_check" not in kinds, kinds


async def test_single_check_answer_refused_while_order_open(api: httpx.AsyncClient) -> None:
    coach, parent, event_id, order_id, noah, leo = await _reported_order(api)
    await _drop_first_day(api, coach, event_id)
    [check] = await db.db.query("SELECT id FROM claim_checks WHERE registration_id = $1 AND answered_at IS NULL", [noah])
    denied = await api.post(f"/v1/coach/money/checks/{check['id']}/answer", headers=keyed(coach), json={"got": False})
    assert denied.status_code == 409, denied.text[:300]
    assert denied.json()["error"]["details"]["reason"] == "order_open"
    yes = await api.post(f"/v1/coach/money/checks/{check['id']}/answer", headers=keyed(coach), json={"got": True})
    assert yes.status_code == 409, yes.text[:300]
    [still] = await db.db.query("SELECT count(*)::int AS n FROM claim_checks WHERE registration_id IN ($1, $2) AND answered_at IS NULL", [noah, leo])
    assert still["n"] == 2
    got = await api.post("/v1/coach/money/claim-answers", headers=keyed(coach), json={"orderId": order_id, "got": True})
    assert got.is_success, got.text[:300]
    again = await api.post(f"/v1/coach/money/checks/{check['id']}/answer", headers=keyed(coach), json={"got": True})
    assert again.status_code == 200 and again.json()["message"] == "Already answered.", again.text[:300]
    rows = await db.db.query(
        "SELECT registration_id AS rid, amount_cents AS cents FROM refunds_due WHERE registration_id IN ($1, $2) ORDER BY registration_id", [noah, leo]
    )
    assert [r["cents"] for r in rows] == [7500, 7500]
    [paid] = await db.db.query("SELECT count(*)::int AS n FROM event_registrations WHERE id IN ($1, $2) AND payment_status = 'paid_external'", [noah, leo])
    assert paid["n"] == 2
    family = await api.get("/v1/money/ledger", headers=parent)
    done = [r for m in family.json().get("completed", []) for r in m["rows"] if r.get("ref") == order_id]
    assert len(done) == 1 and done[0]["amountCents"] == -30000, family.text[:500]


async def test_single_child_check_answers_directly(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, _ = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8, methods=["card", "venmo", "zelle"])
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    [reg] = made.json()["registrations"]
    sent = await api.post(f"/v1/registrations/{reg['id']}/mark-sent", headers=keyed(parent), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]
    await _drop_first_day(api, coach, event_id)
    [check] = await db.db.query("SELECT id FROM claim_checks WHERE registration_id = $1 AND answered_at IS NULL", [reg["id"]])
    yes = await api.post(f"/v1/coach/money/checks/{check['id']}/answer", headers=keyed(coach), json={"got": True})
    assert yes.is_success, yes.text[:300]


async def test_order_no_denies_the_whole_report(api: httpx.AsyncClient) -> None:
    coach, _, event_id, order_id, noah, leo = await _reported_order(api)
    await _drop_first_day(api, coach, event_id)
    denied = await api.post("/v1/coach/money/claim-answers", headers=keyed(coach), json={"orderId": order_id, "got": False})
    assert denied.is_success, denied.text[:300]
    [open] = await db.db.query("SELECT count(*)::int AS n FROM claim_checks WHERE registration_id IN ($1, $2) AND answered_at IS NULL", [noah, leo])
    assert open["n"] == 0
    [denied] = await db.db.query("SELECT count(*)::int AS n FROM event_registrations WHERE id IN ($1, $2) AND not_received_at IS NOT NULL", [noah, leo])
    assert denied["n"] == 2
    [receipts] = await db.db.query("SELECT count(*)::int AS n FROM outside_receipts WHERE registration_id IN ($1, $2)", [noah, leo])
    assert receipts["n"] == 0
    [refunds] = await db.db.query("SELECT count(*)::int AS n FROM refunds_due WHERE registration_id IN ($1, $2)", [noah, leo])
    assert refunds["n"] == 0


async def test_two_devices_answer_once(api: httpx.AsyncClient) -> None:
    import asyncio

    coach, _, event_id, order_id, noah, leo = await _reported_order(api)
    await _drop_first_day(api, coach, event_id)
    first, second = await asyncio.gather(
        api.post("/v1/coach/money/claim-answers", headers=keyed(coach), json={"orderId": order_id, "got": True}),
        api.post("/v1/coach/money/claim-answers", headers=keyed(coach), json={"orderId": order_id, "got": True}),
    )
    assert first.is_success and second.is_success, (first.text[:200], second.text[:200])
    assert "Already answered" in (first.json()["message"] + second.json()["message"])
    rows = await db.db.query("SELECT COALESCE(sum(amount_cents), 0)::int AS n FROM refunds_due WHERE registration_id IN ($1, $2)", [noah, leo])
    assert rows[0]["n"] == 15000
    [receipts] = await db.db.query("SELECT count(*)::int AS n FROM outside_receipts WHERE registration_id IN ($1, $2)", [noah, leo])
    assert receipts["n"] == 2


async def test_family_takeoff_keeps_one_row_and_sums(api: httpx.AsyncClient) -> None:
    coach, parent, event_id, order_id, noah, leo = await _reported_order(api)
    [day] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id LIMIT 1", [event_id])
    off = await api.post(f"/v1/registrations/{noah}/days/{day['id']}/cancel", headers=keyed(parent))
    assert off.is_success, off.text[:300]
    todo = await api.get("/v1/todo", headers=coach)
    kinds = [row["kind"] for row in todo.json()["cards"]]
    assert kinds.count("claim") == 1, kinds
    assert "claim_check" not in kinds, kinds
    got = await api.post("/v1/coach/money/claim-answers", headers=keyed(coach), json={"orderId": order_id, "got": True})
    assert got.is_success, got.text[:300]
    [completed] = await db.db.query("SELECT COALESCE(sum(paid_external_cents), 0)::int AS n FROM event_registrations WHERE id IN ($1, $2)", [noah, leo])
    assert completed["n"] == 26250


async def test_money_shows_one_row_for_the_order(api: httpx.AsyncClient) -> None:
    coach, _, event_id, order_id, _, _ = await _reported_order(api)
    await _drop_first_day(api, coach, event_id)
    ledger = await api.get("/v1/money/ledger", headers=coach)
    assert ledger.json()["pendingCount"] == 1, ledger.text[:500]
    [row] = ledger.json()["pending"]
    assert (row["ref"], row["amountCents"]) == (order_id, 30000)


async def _claim_day_words(api: httpx.AsyncClient, coach: dict[str, str]) -> str:
    todo = await api.get("/v1/todo", headers=coach)
    [card] = [row for row in todo.json()["cards"] if row["kind"] == "claim"]
    return card["text"].rsplit(" on ", 1)[1]


async def test_claim_names_the_days_that_were_paid(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8, methods=["card", "venmo", "zelle"])
    noah, _ = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id)
    [order_row] = await db.db.query("SELECT order_id AS id FROM event_registrations WHERE id = $1", [noah])
    await _drop_first_day(api, coach, event_id)
    sent = await api.post(f"/v1/orders/{order_row['id']}/mark-sent", headers=keyed(parent), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]
    assert " and " not in await _claim_day_words(api, coach)


async def test_claim_keeps_its_days_after_a_later_cancel(api: httpx.AsyncClient) -> None:
    coach, _, event_id, _, _, _ = await _reported_order(api)
    before = await _claim_day_words(api, coach)
    await _drop_first_day(api, coach, event_id)
    assert await _claim_day_words(api, coach) == before
    ledger = await api.get("/v1/money/ledger", headers=coach)
    [row] = ledger.json()["pending"]
    [confirm] = [a["confirm"] for a in row["actions"] if a["key"] == "gotIt"]
    assert " at " not in confirm.split("?")[0], confirm


async def test_claim_names_both_sessions_of_one_day(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8, methods=["card", "venmo", "zelle"])
    noah, _ = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id)
    [order_row] = await db.db.query("SELECT order_id AS id FROM event_registrations WHERE id = $1", [noah])
    await db.db.query(
        "UPDATE event_days d SET starts_at = x.starts_at + interval '6 hours', ends_at = x.ends_at + interval '6 hours', date = x.date"
        " FROM (SELECT starts_at, ends_at, date FROM event_days WHERE event_id = $1 ORDER BY starts_at DESC LIMIT 1) x"
        " WHERE d.id = (SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at LIMIT 1)",
        [event_id],
    )
    sent = await api.post(f"/v1/orders/{order_row['id']}/mark-sent", headers=keyed(parent), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]
    assert (await _claim_day_words(api, coach)).endswith(" at 9 AM and 3 PM.")


async def _event_days(event_id: str) -> list[dict]:
    return await db.db.query("SELECT date::text AS day, status FROM event_days WHERE event_id = $1 ORDER BY starts_at", [event_id])


async def test_question_before_a_report_names_only_the_days_that_are_on(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8, methods=["card", "venmo", "zelle"])
    await _order_signup(api, parent, event_id, option_id, noah_id, leo_id)
    await _drop_first_day(api, coach, event_id)
    ledger = await api.get("/v1/money/ledger", headers=coach)
    [row] = ledger.json()["pending"]
    [confirm] = [a["confirm"] for a in row["actions"] if a["key"] == "gotIt"]
    [stays] = [d["day"] for d in await _event_days(event_id) if d["status"] == "scheduled"]
    assert confirm.endswith(f"(Noah and Leo), {event_days_label([stays])}?"), confirm
