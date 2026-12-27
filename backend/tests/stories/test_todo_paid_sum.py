import httpx

from app.core import db
from tests.stories.conftest import keyed
from tests.stories.test_claim_one_answer import _camp, _coach, _family, _order_signup
from tests.stories.test_pay_after_the_lesson import _booked


async def _done_row(api: httpx.AsyncClient, parent: dict[str, str]) -> str:
    thread = await api.get("/v1/todo/thread?includeDone=true", headers=parent)
    assert thread.status_code == 200, thread.text[:300]
    rows = [row for row in thread.json()["done"] if row["id"].startswith("pay:")]
    assert len(rows) == 1, rows
    return rows[0]["outcome"]


async def _reported_from_todo(api: httpx.AsyncClient) -> tuple[dict[str, str], dict[str, str], str, str]:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8, methods=["card", "venmo", "zelle"])
    noah, _ = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id)
    [order] = await db.db.query("SELECT order_id AS id FROM event_registrations WHERE id = $1", [noah])
    sent = await api.post(f"/v1/orders/{order['id']}/mark-sent", headers=keyed(parent), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]
    assert await _done_row(api, parent) == "Reported $300 sent · waiting for Alex"
    return coach, parent, order["id"], noah


async def test_done_says_the_whole_bill_after_got_it_in_money(api: httpx.AsyncClient) -> None:
    coach, parent, order_id, _ = await _reported_from_todo(api)
    got = await api.post(f"/v1/orders/{order_id}/mark-paid", headers=keyed(coach), json={"method": "venmo"})
    assert got.is_success, got.text[:300]
    assert await _done_row(api, parent) == "Paid Alex $300"


async def test_done_waits_for_both_children_on_the_camp_page(api: httpx.AsyncClient) -> None:
    coach, parent, _, noah = await _reported_from_todo(api)
    [leo] = [r["id"] for r in await db.db.query("SELECT id FROM event_registrations WHERE id <> $1", [noah])]
    for child in (noah, leo):
        assert await _done_row(api, parent) == "Reported $300 sent · waiting for Alex"
        got = await api.post(f"/v1/host/registrations/{child}/mark-paid", headers=keyed(coach), json={"method": "venmo"})
        assert got.is_success, got.text[:300]
    assert await _done_row(api, parent) == "Paid Alex $300"


async def test_done_says_the_whole_bill_after_a_day_was_cancelled(api: httpx.AsyncClient) -> None:
    coach, parent, order_id, noah = await _reported_from_todo(api)
    [event] = await db.db.query("SELECT event_id AS id FROM event_registrations WHERE id = $1", [noah])
    days = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at", [event["id"]])
    gone = await api.post(f"/v1/host/events/{event['id']}/days/{days[1]['id']}/cancel", headers=keyed(coach), json={"reason": "weather"})
    assert gone.is_success, gone.text[:300]
    got = await api.post("/v1/coach/money/claim-answers", headers=keyed(coach), json={"orderId": order_id, "got": True})
    assert got.is_success, got.text[:300]
    assert await _done_row(api, parent) == "Paid Alex $300"


async def test_done_keeps_waiting_when_it_never_came(api: httpx.AsyncClient) -> None:
    coach, parent, order_id, noah = await _reported_from_todo(api)
    [event] = await db.db.query("SELECT event_id AS id FROM event_registrations WHERE id = $1", [noah])
    days = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at", [event["id"]])
    await api.post(f"/v1/host/events/{event['id']}/days/{days[1]['id']}/cancel", headers=keyed(coach), json={"reason": "weather"})
    no = await api.post("/v1/coach/money/claim-answers", headers=keyed(coach), json={"orderId": order_id, "got": False})
    assert no.is_success, no.text[:300]
    thread = (await api.get("/v1/todo/thread?includeDone=true", headers=parent)).json()
    assert [r["outcome"] for r in thread["done"] if r["outcome"].startswith("Paid")] == []


async def test_done_waits_for_both_children_of_a_class(api: httpx.AsyncClient) -> None:
    coach, parent, _, ids = await _booked(api, 2)
    [order] = await db.db.query("SELECT DISTINCT order_id AS id FROM bookings")
    assert (await api.post(f"/v1/orders/{order['id']}/mark-sent", headers=keyed(parent), json={"method": "venmo"})).is_success
    for child in ids:
        assert await _done_row(api, parent) == "Reported $60 sent · waiting for Alex"
        assert (await api.post(f"/v1/coach/bookings/{child}/mark-paid", headers=keyed(coach), json={"method": "venmo"})).is_success
    assert await _done_row(api, parent) == "Paid Alex $60"
    told = await db.db.query("SELECT body FROM notifications WHERE kind = 'payment.received' ORDER BY body")
    assert [t["body"] for t in told] == [f"Alex got your $30 by Venmo for {name}’s Clinic." for name in ("Leo", "Noah")]
