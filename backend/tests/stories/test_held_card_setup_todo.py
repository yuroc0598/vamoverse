import re
from uuid import uuid4

import httpx

from app.core import db
from app.domains.payments.service.to_pay import to_pay_read
from tests import world
from tests.api.people import on_the_phone


async def _coach() -> dict:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', stripe_account_id = 'acct_199', charges_enabled = true, payouts_enabled = true WHERE id = $1",
        [teacher["providerId"]],
    )
    return teacher


async def _held_booking(api: httpx.AsyncClient, teacher: dict, parent: dict) -> str:
    lesson = await world.lesson(teacher, kind="group", title="Held class", capacity=8, priceCents=4500, methods=["card"], audience="all")
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    made = await api.post(
        "/v1/bookings", headers={**(await on_the_phone(parent)), "Idempotency-Key": uuid4().hex}, json={"sessionId": srow["id"], "method": "card"}
    )
    assert made.status_code == 201, made.text[:300]
    assert made.json()["booking"]["status"] == "held"
    booking_id = made.json()["booking"]["id"]
    await db.db.query("UPDATE payments SET purpose = 'card_setup', amount_cents = 0, processing_fee_cents = 0 WHERE booking_id = $1", [booking_id])
    return booking_id


async def _todo_cards(api: httpx.AsyncClient, parent: dict) -> list:
    todos = await api.get("/v1/todo", headers=await on_the_phone(parent))
    assert todos.status_code == 200, todos.text[:300]
    return todos.json()["cards"]


async def test_held_card_setup_stands_in_todo(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _coach()
    parent = await world.player("Priya Held")
    booking_id = await _held_booking(api, teacher, parent)
    [card] = [c for c in await _todo_cards(api, parent) if c["id"] == f"pay:{booking_id}"]
    assert "Spot held until" in card["text"] and "$" not in card["text"]
    assert card.get("detail") == "Nothing is charged now"
    [action] = [a for a in card["actions"] if a["key"] == "pay"]
    assert (action["label"], action["command"]) == ("Save card", "bookings.checkout")
    assert [a for a in card["actions"] if a["key"] == "iPaid"] == []
    pay = await to_pay_read(db.db, parent["userId"])
    assert pay["toPay"] is not None and (pay["toPay"]["totalCents"], pay["toPay"]["count"]) == (0, 0)
    ledger = await api.get("/v1/money/ledger", headers=await on_the_phone(parent))
    assert [r for r in ledger.json()["pending"] if r.get("ref") == booking_id] == []


async def test_held_card_setup_gone_when_saved(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _coach()
    parent = await world.player("Saver Held")
    booking_id = await _held_booking(api, teacher, parent)
    [card] = [c for c in await _todo_cards(api, parent) if c["id"] == f"pay:{booking_id}"]
    [action] = [a for a in card["actions"] if a["key"] == "pay"]
    opened = await api.post(f"/v1/bookings/{booking_id}/checkout", headers={**(await on_the_phone(parent)), "Idempotency-Key": uuid4().hex}, json={})
    assert opened.is_success, opened.text[:300]
    setup = re.search(r"id=(py_[0-9a-f]+|pay_[0-9a-f]+|cs_[0-9a-f]+)", opened.json()["checkoutUrl"])
    assert setup, opened.json()
    done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": setup.group(1)})
    assert done.is_success, done.text[:300]
    assert action["label"] == "Save card"
    rest = [c for c in await _todo_cards(api, parent) if "Spot held until" in c["text"]]
    assert rest == []


async def test_held_card_setup_gone_when_let_go(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _coach()
    parent = await world.player("Letgo Held")
    booking_id = await _held_booking(api, teacher, parent)
    gone = await api.post(f"/v1/bookings/{booking_id}/release-checkout", headers={**(await on_the_phone(parent)), "Idempotency-Key": uuid4().hex}, json={})
    assert gone.is_success, gone.text[:300]
    assert [c for c in await _todo_cards(api, parent) if c["id"] == f"pay:{booking_id}"] == []


async def test_held_card_setup_gone_when_expired(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _coach()
    parent = await world.player("Old Held")
    booking_id = await _held_booking(api, teacher, parent)
    await db.db.query("UPDATE bookings SET hold_expires_at = now() - interval '1 minute' WHERE id = $1", [booking_id])
    assert [c for c in await _todo_cards(api, parent) if c["id"] == f"pay:{booking_id}"] == []
