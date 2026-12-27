from __future__ import annotations

from datetime import date

from app.core import db
from app.domains.payments.service.camp_day_text import camp_days_text
from app.domains.payments.service.ledger import money_ledger
from app.domains.students.service.student_page import get_student
from app.shared.time import clock
from tests import world


async def test_not_paid_mirrors_money_pending(database: db.Db) -> None:
    clock.pin(clock.now())
    try:
        await _mirrors_money_pending()
    finally:
        clock.pin(None)


async def _mirrors_money_pending() -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alexr' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Lee")
    noah = await world.junior(parent, "Noah", 2016)
    leo = await world.junior(parent, "Leo", 2018)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], leo["id"]]])
    camp = await world.camp(
        teacher,
        title="Winter Junior Camp",
        audience="all",
        methods=["venmo"],
        schedule={"startDate": world.in_days(2), "endDate": world.in_days(3), "startTime": "09:00", "endTime": "12:00"},
        options=[{"label": "Whole camp", "priceCents": 15000}],
    )
    event_id = camp["event"]["id"]
    await world.registered(parent, camp, playerId=noah["id"])
    await world.registered(parent, camp, playerId=leo["id"])
    await db.db.query(
        "INSERT INTO orders (id, payer_user_id, provider_id, kind, request_id) VALUES ('ord_np', $1, $2, 'event', 'request_np')",
        [parent["userId"], teacher["providerId"]],
    )
    await db.db.query(
        "UPDATE event_registrations SET order_id = 'ord_np', payment_status = 'due', pay_method = 'venmo', sent_method = 'venmo',"
        " sent_at = now(), sent_cents = 15000 WHERE event_id = $1",
        [event_id],
    )
    lesson = await world.lesson(teacher, audience="all", capacity=8, title="Private lesson", priceCents=6000, methods=["venmo"], startDate=world.in_days(4))
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    made = await world.booked(parent, srow["id"], playerIds=[noah["id"]])
    await db.db.query("UPDATE bookings SET payment_status = 'due', pay_method = 'venmo' WHERE id = $1", [made["booking"]["id"]])
    seen = await get_student(db.db, teacher["providerId"], noah["id"])
    assert seen["notPaid"] is not None
    rows = seen["notPaid"]["rows"]
    assert [(r["title"], r["amountCents"]) for r in rows] == [
        ("Noah\u2019s private lesson", 6000),
        ("Winter Junior Camp · Noah and Leo", 30000),
    ]
    assert seen["notPaid"]["amountCents"] == 36000
    assert rows[1]["reportedText"] == "Dave says it\u2019s paid" and rows[0]["reportedText"] is None
    assert rows[0]["path"].startswith("/money/payment/booking/") and rows[1]["path"].startswith("/money/payment/registration/")
    assert rows[0]["playerName"] == "Noah Lee" and rows[1]["playerName"] == "Noah Lee"
    assert rows[0]["markPaidMethods"] == ["venmo"] and rows[1]["markPaidMethods"] == [], "a bill for two children is answered in Money"
    day = date.fromisoformat(world.in_days(4))
    assert rows[0]["whenText"] == f"{day.strftime('%a')}, {day.strftime('%b')} {day.day}"
    starts = [r["startsAt"] for r in await db.db.query('SELECT starts_at AS "startsAt" FROM event_days WHERE event_id = $1 ORDER BY starts_at', [event_id])]
    [ev] = await db.db.query("SELECT timezone FROM events WHERE id = $1", [event_id])
    assert rows[1]["whenText"] == camp_days_text(starts, ev["timezone"], starts)
    book = await money_ledger(db.db, teacher)
    assert [(r["title"], r["amountCents"]) for r in book["pending"]] == [(r["title"], r["amountCents"]) for r in rows]
    other = await get_student(db.db, teacher["providerId"], leo["id"])
    assert other["notPaid"] is not None
    assert [(r["title"], r["amountCents"]) for r in other["notPaid"]["rows"]] == [("Winter Junior Camp · Noah and Leo", 30000)]
