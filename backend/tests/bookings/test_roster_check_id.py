from __future__ import annotations

from typing import Any

from app.core import db
from app.domains.bookings.service import roster as roster_svc
from app.domains.events.service import host as host_svc
from app.domains.payments.service.claim_answers import plain_id
from tests import world


async def _reported_booking(database: db.Db) -> tuple[Any, Any, str]:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alexr' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Lee")
    noah = await world.junior(parent, "Noah", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [noah["id"]])
    lesson = await world.lesson(teacher, audience="all", capacity=8, title="Check clinic", priceCents=3000, methods=["venmo"], startDate=world.in_days(2))
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    made = await world.booked(parent, srow["id"], playerIds=[noah["id"]])
    booking_id = made["booking"]["id"]
    await db.db.query(
        "UPDATE bookings SET payment_status = 'due', pay_method = 'venmo', sent_method = 'venmo', sent_at = now(), sent_cents = 3000 WHERE id = $1",
        [booking_id],
    )
    return teacher, srow["id"], booking_id


async def test_lesson_roster_claim_carries_open_check_id(database: db.Db) -> None:
    teacher, session_id, booking_id = await _reported_booking(database)
    assert teacher["providerId"] is not None
    [entry] = await roster_svc.list_roster(db.db, teacher["providerId"], session_id)
    assert entry["sentClaim"] is not None and entry["sentClaim"]["checkId"] is None
    await db.db.query(
        "INSERT INTO claim_checks (id, provider_id, booking_id, claim_cents, method, claimed_at, back_cents, reason)"
        " VALUES ('chk_roster', $1, $2, 3000, 'venmo', now(), 0, 'Lesson cancelled')",
        [teacher["providerId"], booking_id],
    )
    [entry] = await roster_svc.list_roster(db.db, teacher["providerId"], session_id)
    assert entry["sentClaim"] is not None and plain_id(entry["sentClaim"]["checkId"] or "") == "chk_roster"
    await db.db.query("UPDATE claim_checks SET got = true, answered_at = now() WHERE id = 'chk_roster'")
    [entry] = await roster_svc.list_roster(db.db, teacher["providerId"], session_id)
    assert entry["sentClaim"] is not None and entry["sentClaim"]["checkId"] is None


async def _reported_camp(database: db.Db, kind: str) -> tuple[Any, Any]:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alexr' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Lee")
    noah = await world.junior(parent, "Noah", 2016)
    options = [{"label": "Whole camp", "priceCents": 7500}]
    if kind == "match":
        options = [{"label": "Open", "priceCents": 7500, "capacity": 16, "division": {"format": "singles", "gender": "open"}}]
    camp = await world.camp(
        teacher,
        kind=kind,
        title="Check camp",
        audience="all",
        methods=["venmo"],
        options=options,
    )
    event_id = camp["event"]["id"]
    await world.registered(parent, camp, playerId=noah["id"])
    await db.db.query(
        "UPDATE event_registrations SET payment_status = 'due', pay_method = 'venmo', sent_method = 'venmo', sent_at = now(), sent_cents = 7500"
        " WHERE event_id = $1",
        [event_id],
    )
    return teacher, event_id


async def test_camp_and_tournament_lists_carry_open_check_id(database: db.Db) -> None:
    for kind in ("camp", "match"):
        teacher, event_id = await _reported_camp(database, kind)
        assert teacher["providerId"] is not None
        [reg] = await db.db.query("SELECT id FROM event_registrations WHERE event_id = $1", [event_id])
        [row] = await host_svc.list_event_registrations(db.db, teacher, event_id, None)
        assert row["sentClaim"] is not None and row["sentClaim"]["checkId"] is None
        await db.db.query(
            "INSERT INTO claim_checks (id, provider_id, registration_id, claim_cents, method, claimed_at, back_cents, reason)"
            " VALUES ($1, $2, $3, 7500, 'venmo', now(), 0, 'Camp cancelled')",
            [f"chk_{kind}", teacher["providerId"], reg["id"]],
        )
        [row] = await host_svc.list_event_registrations(db.db, teacher, event_id, None)
        assert row["sentClaim"] is not None and plain_id(row["sentClaim"]["checkId"] or "") == f"chk_{kind}"
