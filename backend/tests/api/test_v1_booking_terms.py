from datetime import timedelta
from pathlib import Path

import httpx

from app.core import db, ids
from app.domains.bookings.repo import queries as booking_queries
from app.domains.bookings.repo.move_requests import BOOKING_RULES_MANY
from app.domains.bookings.repo.owed import pay_deadline_sql
from app.domains.bookings.service.booking_rule import booking_rule
from app.domains.bookings.service.cancel_quote import build_cancel_quote
from app.domains.bookings.service.records import get_booking
from app.domains.schedule.service.sessions import require_session
from tests import world
from tests.api.people import on_the_phone

BACKFILL = Path(__file__).resolve().parent.parent.parent.parent / "db" / "migrations" / "0250_booking_terms_backfill.sql"

DUE_AT = (
    f'SELECT {pay_deadline_sql("make_interval(hours => COALESCE(b.cancel_window_hours, pr.cancel_window_hours))")} AS "dueAt"'
    " FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN providers pr ON pr.id = b.provider_id WHERE b.id = $1"
)


async def _old_booking() -> tuple[dict[str, object], dict[str, object], str, str]:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-tennis' WHERE id = $1", [teacher["providerId"]])
    person = await world.player("Dave Kim")
    [mine] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [person["userId"]])
    group = await world.lesson(teacher, priceCents=9000, methods=["venmo"], audience="all")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    made = await world.booked(person, session["id"], playerIds=[mine["id"]], method="venmo")
    bid = made["booking"]["id"]
    await db.db.query("UPDATE bookings SET cancel_window_hours = NULL, late_cancel_fee_pct = NULL, no_show_fee_pct = NULL WHERE id = $1", [bid])
    return teacher, person, session["id"], bid


async def test_old_booking_keeps_migrate_time_terms(api: httpx.AsyncClient) -> None:
    teacher, person, session_id, bid = await _old_booking()
    await db.db.query(BACKFILL.read_text())
    await db.db.query(
        "UPDATE providers SET cancel_window_hours = 12, late_cancel_fee_pct = 100, no_show_fee_pct = 0 WHERE id = $1",
        [teacher["providerId"]],
    )
    assert await booking_rule(db.db, bid) == {"cancelWindowHours": 24, "lateCancelFeePct": 50, "noShowFeePct": 100}
    booking = await get_booking(db.db, bid)
    assert booking is not None
    session = await require_session(db.db, session_id)
    [todo] = await db.db.query(DUE_AT, [bid])
    assert todo["dueAt"] == session["startsAt"] - timedelta(hours=24)
    [planned] = await db.db.query(booking_queries.PLANNED_CARD, [bid, person["userId"]])
    assert planned["windowHours"] == 24
    quote = await build_cancel_quote(db.db, session, [booking])
    [player] = quote["players"]
    assert player["money"]["freeUntil"] == session["startsAt"] - timedelta(hours=24)
    assert player["money"]["windowHours"] == 24
    [many] = await db.db.query(BOOKING_RULES_MANY, [[bid]])
    assert (many["cancelWindowHours"], many["lateCancelFeePct"], many["noShowFeePct"]) == (24, 50, 100)


async def test_backfill_keeps_existing_values(api: httpx.AsyncClient) -> None:
    _, _, _, bid = await _old_booking()
    await db.db.query("UPDATE bookings SET cancel_window_hours = 48, late_cancel_fee_pct = 10, no_show_fee_pct = 20 WHERE id = $1", [bid])
    teacher = await world.coach("Sam Rivera")
    event = await world.camp(teacher, refund={"fullRefundDaysBefore": 7, "lateRefundPct": 50})
    person = await world.player("Eve Kim")
    made = await world.registered(person, event, method="venmo")
    rid = made["registration"]["id"]
    await db.db.query("UPDATE event_registrations SET refund_full_days_before = NULL, refund_late_pct = NULL WHERE id = $1", [rid])
    await db.db.query(BACKFILL.read_text())
    [kept] = await db.db.query("SELECT cancel_window_hours, late_cancel_fee_pct, no_show_fee_pct FROM bookings WHERE id = $1", [bid])
    assert (kept["cancel_window_hours"], kept["late_cancel_fee_pct"], kept["no_show_fee_pct"]) == (48, 10, 20)
    [reg] = await db.db.query("SELECT refund_full_days_before, refund_late_pct FROM event_registrations WHERE id = $1", [rid])
    assert (reg["refund_full_days_before"], reg["refund_late_pct"]) == (7, 50)


async def test_a_booking_without_terms_never_breaks_a_page(api: httpx.AsyncClient) -> None:
    teacher, person, session_id, bid = await _old_booking()
    family, coach = await on_the_phone(person), await on_the_phone(teacher)
    for path in (f"/v1/bookings/{bid}", "/v1/money/ledger", "/v1/todo"):
        page = await api.get(path, headers=family)
        assert page.status_code == 200, (path, page.text[:300])
    for path in (f"/v1/coach/bookings/{bid}/remove-preview", "/v1/money/ledger", "/v1/todo"):
        page = await api.get(path, headers=coach)
        assert page.status_code == 200, (path, page.text[:300])
    wish = {"sessionId": session_id, "startTime": "19:00"}
    glimpse = await api.post("/v1/coach/move-preview", headers=coach, json={"wish": wish})
    assert glimpse.status_code == 200, glimpse.text[:300]
    asked = await api.post(
        "/v1/coach/move-requests",
        headers={**coach, "Idempotency-Key": ids.new_id("tst")},
        json={"wish": wish, "version": glimpse.json()["version"], "reasonKey": "court_availability"},
    )
    assert asked.status_code == 201, asked.text[:300]
