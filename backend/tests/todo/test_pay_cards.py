from __future__ import annotations

from typing import Any

from app.core import db
from app.domains.todo.service.todo_list import todo_list
from tests import world


async def _family_with_bills(database: db.Db) -> tuple[Any, Any, Any, Any]:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Rosa Diaz")
    noah = await world.junior(parent, "Noah", 2016)
    mia = await world.junior(parent, "Mia", 2018)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], mia["id"]]])
    return teacher, parent, noah, mia


async def test_open_payment_shows_reason_and_amount_once_per_bill(database: db.Db) -> None:
    teacher, parent, noah, mia = await _family_with_bills(database)
    assert teacher["providerId"] is not None
    lesson = await world.lesson(teacher, audience="all", capacity=8, title="Due clinic", startDate=world.in_days(2))
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    await db.db.query(
        "INSERT INTO orders (id, payer_user_id, provider_id, kind, request_id) VALUES ('ord_todo', $1, $2, 'booking', 'request_todo')",
        [parent["userId"], teacher["providerId"]],
    )
    await world.booked(parent, srow["id"], playerIds=[noah["id"]])
    await world.booked(parent, srow["id"], playerIds=[mia["id"]])
    await db.db.query(
        "UPDATE bookings SET payment_status = 'due', pay_method = 'venmo', price_cents = 3000, order_id = 'ord_todo' WHERE session_id = $1", [srow["id"]]
    )
    seen = await todo_list(db.db, parent)
    pays = [c for c in seen["cards"] if c["kind"] == "pay"]
    assert len(pays) == 1
    assert "$60" in pays[0]["text"] and "Due clinic" in pays[0]["text"]


async def test_reported_and_paid_bills_leave_to_do(database: db.Db) -> None:
    teacher, parent, noah, _ = await _family_with_bills(database)
    assert teacher["providerId"] is not None
    lesson = await world.lesson(teacher, audience="all", capacity=8, title="Gone clinic", startDate=world.in_days(2))
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    await world.booked(parent, srow["id"], playerIds=[noah["id"]])
    await db.db.query("UPDATE bookings SET payment_status = 'due', pay_method = 'venmo', price_cents = 3000 WHERE session_id = $1", [srow["id"]])
    before = await todo_list(db.db, parent)
    assert len([c for c in before["cards"] if c["kind"] == "pay"]) == 1
    await db.db.query("UPDATE bookings SET sent_method = 'venmo', sent_at = now(), sent_cents = 3000 WHERE session_id = $1", [srow["id"]])
    reported = await todo_list(db.db, parent)
    assert not [c for c in reported["cards"] if c["kind"] == "pay"]
    await db.db.query("UPDATE bookings SET payment_status = 'paid_external', paid_external_at = now() WHERE session_id = $1", [srow["id"]])
    paid = await todo_list(db.db, parent)
    assert not [c for c in paid["cards"] if c["kind"] == "pay"]


async def test_failed_card_and_late_fee_name_their_reason(database: db.Db) -> None:
    teacher, parent, noah, mia = await _family_with_bills(database)
    assert teacher["providerId"] is not None
    broke = await world.lesson(teacher, audience="all", capacity=8, title="Broke clinic", startDate=world.in_days(2))
    [brow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [broke["offering"]["id"]])
    late = await world.lesson(teacher, audience="all", capacity=8, title="Late clinic", startDate=world.in_days(3))
    [lrow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [late["offering"]["id"]])
    await world.booked(parent, brow["id"], playerIds=[noah["id"]])
    await world.booked(parent, lrow["id"], playerIds=[mia["id"]])
    await db.db.query(
        "UPDATE bookings SET payment_status = 'failed', pay_method = 'card', card_timing = 'at_booking', price_cents = 3000 WHERE session_id = $1", [brow["id"]]
    )
    await db.db.query(
        "UPDATE bookings SET status = 'late_cancelled', payment_status = 'due', pay_method = 'venmo', price_cents = 1500 WHERE session_id = $1", [lrow["id"]]
    )
    seen = await todo_list(db.db, parent)
    pays = {c["path"]: c for c in seen["cards"] if c["kind"] == "pay"}
    assert len(pays) == 2
    [failed] = [c for c in pays.values() if "Broke clinic" in c["text"]]
    assert (failed.get("detail") or "") != "" or "fail" in failed["text"].lower()
    [fee] = [c for c in pays.values() if "Late clinic" in c["text"]]
    assert "late" in fee["text"].lower() and "$15" in fee["text"]


async def test_ipaid_carries_methods_and_default(database: db.Db) -> None:
    teacher, parent, noah, _ = await _family_with_bills(database)
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET venmo_handle = 'alexr', zelle_contact = 'alex@x.com' WHERE id = $1", [teacher["providerId"]])
    lesson = await world.lesson(teacher, audience="all", capacity=8, title="Ways", priceCents=9000, methods=["venmo", "zelle"], startDate=world.in_days(2))
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    made = await world.booked(parent, srow["id"], playerIds=[noah["id"]], method="venmo")
    await db.db.query("UPDATE bookings SET pay_method = NULL WHERE id = $1", [made["booking"]["id"]])
    cards = await todo_list(db.db, parent)
    [card] = [c for c in cards["cards"] if c["id"] == f"pay:{made['booking']['id']}"]
    [ipaid] = [a for a in card["actions"] if a["key"] == "iPaid"]
    assert ipaid["methods"] == ["venmo", "zelle"] and ipaid["defaultMethod"] is None
    assert ipaid["request"]["body"] == {"seenAmountCents": ipaid["request"]["body"]["seenAmountCents"]}
    await db.db.query("UPDATE bookings SET pay_method = 'venmo' WHERE id = $1", [made["booking"]["id"]])
    cards = await todo_list(db.db, parent)
    [card] = [c for c in cards["cards"] if c["id"] == f"pay:{made['booking']['id']}"]
    [ipaid] = [a for a in card["actions"] if a["key"] == "iPaid"]
    assert ipaid["methods"] == ["venmo", "zelle"] and ipaid["defaultMethod"] == "venmo"
    assert ipaid["request"]["body"]["method"] == "venmo"
