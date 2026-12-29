import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import money
from tests.stories.conftest import keyed


async def _lesson(teacher: dict, **over) -> str:
    body = {"kind": "group", "capacity": 4, "priceCents": 4000, "methods": ["venmo"], "audience": "all"}
    body.update(over)
    group = await world.lesson(teacher, **body)
    return (await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]]))[0]["id"]


async def _family() -> tuple[dict, dict, list[str]]:
    teacher = await money.coach()
    parent = await world.player("Dave Parent")
    kids = [await world.junior(parent, "Mia Kid", 2016), await world.junior(parent, "Leo Kid", 2017)]
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[k["id"] for k in kids]])
    return teacher, parent, [k["id"] for k in kids]


async def _book(api: httpx.AsyncClient, parent: dict, session_id: str, kids: list[str]) -> dict:
    made = await api.post(
        "/v1/bookings",
        headers={**keyed(await on_the_phone(parent)), "Idempotency-Key": f"ord-{session_id[:8]}"},
        json={"sessionId": session_id, "playerIds": kids, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    return made.json()


async def _calendar(api: httpx.AsyncClient, parent: dict) -> list[dict]:

    page = await api.get(
        "/v1/calendar",
        headers=keyed(await on_the_phone(parent)),
        params={"from": world.today(), "to": world.in_days(30)},
    )
    assert page.status_code == 200, page.text[:200]
    return page.json()["items"]


async def test_open_claim_reads_same_everywhere(api: httpx.AsyncClient) -> None:
    teacher, parent, kids = await _family()
    session_id = await _lesson(teacher)
    booked = await _book(api, parent, session_id, kids)
    order_id = booked["order"]["id"]
    sent = await api.post(f"/v1/orders/{order_id}/mark-sent", headers=keyed(await on_the_phone(parent)), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    label = "You paid $80 · waiting for Alex"
    details = [(await api.get(f"/v1/bookings/{b['id']}", headers=keyed(await on_the_phone(parent)))).json() for b in booked["bookings"]]
    assert [d["orderStatus"]["label"] for d in details] == [label, label]
    assert [d["orderStatus"]["ref"] for d in details] == [order_id, order_id]
    assert [d["orderStatus"]["amountCents"] for d in details] == [8000, 8000]
    items = [i for i in await _calendar(api, parent) for b in booked["bookings"] if i.get("link", {}).get("bookingId") == b["id"]]
    assert [i["pay"] for i in items] == [{"key": "sent", "label": label}] * 2
    pending = (await money.read(api, parent))["pending"]
    assert [(p["kind"], p["ref"], p["label"], p["amountCents"]) for p in pending] == [("order", order_id, label, -8000)]
    before = await _db.db.query("SELECT count(*)::int AS n FROM notifications")
    refused = await api.post(f"/v1/orders/{order_id}/pay-by-card", headers=keyed(await on_the_phone(parent)), json={})
    assert refused.json()["error"]["details"]["reason"] == "claim_pending"
    assert (await _db.db.query("SELECT count(*)::int AS n FROM notifications")) == before
    stranger = await world.player("Eve Stranger")
    assert (await money.read(api, stranger))["pending"] == []
    assert await _calendar(api, stranger) == []
    denied = await api.get(f"/v1/bookings/{booked['bookings'][0]['id']}", headers=keyed(await on_the_phone(stranger)))
    assert denied.status_code in (403, 404)


async def test_claim_boundaries_hold(api: httpx.AsyncClient) -> None:
    teacher, parent, kids = await _family()
    session_id = await _lesson(teacher)
    booked = await _book(api, parent, session_id, kids)
    first = await api.post(f"/v1/bookings/{booked['bookings'][0]['id']}/mark-sent", headers=keyed(await on_the_phone(parent)), json={"method": "venmo"})
    assert first.status_code == 200, first.text[:200]
    details = [(await api.get(f"/v1/bookings/{b['id']}", headers=keyed(await on_the_phone(parent)))).json() for b in booked["bookings"]]
    assert [(d["orderStatus"]["scope"], d["orderStatus"]["state"]) for d in details] == [("booking", "sent"), ("booking", "due")]
    assert [d["orderStatus"]["label"] for d in details] == ["You paid $40 · waiting for Alex", "To pay"]
    assert [d["orderStatus"]["ref"] for d in details] == [b["id"] for b in booked["bookings"]]
    assert (await money.read(api, parent))["pending"] != []
    items = await _calendar(api, parent)
    sent_items = [i for i in items if i.get("link", {}).get("bookingId") == booked["bookings"][0]["id"]]
    assert [i["pay"] for i in sent_items] == [{"key": "sent", "label": "You paid $40 · waiting for Alex"}]
    due_items = [i for i in items if i.get("link", {}).get("bookingId") == booked["bookings"][1]["id"]]
    assert all("sent" not in str(i.get("pay")) for i in due_items)
    paid = await api.post(f"/v1/coach/bookings/{booked['bookings'][1]['id']}/mark-paid", headers=keyed(await on_the_phone(teacher)), json={"method": "venmo"})
    assert paid.status_code == 200, paid.text[:200]
    late = await api.post(f"/v1/bookings/{booked['bookings'][1]['id']}/mark-sent", headers=keyed(await on_the_phone(parent)), json={"method": "venmo"})
    assert late.json()["error"]["details"]["reason"] == "nothing_owed"
    detail = (await api.get(f"/v1/bookings/{booked['bookings'][1]['id']}", headers=keyed(await on_the_phone(parent)))).json()
    assert detail["orderStatus"] is None
