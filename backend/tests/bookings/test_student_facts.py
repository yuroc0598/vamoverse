from __future__ import annotations

from app.core import db
from app.domains.bookings.service import student_facts as facts_svc
from tests import world


async def test_student_facts_sessions_packs_and_missing(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Rosa Diaz")
    group = await world.lesson(teacher, audience="all", capacity=8, title="Clinic eight", startDate=world.in_days(2))
    [grow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    solo = await world.lesson(teacher, kind="private", audience="all", capacity=1, title="Solo hour", startDate=world.in_days(3))
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [solo["offering"]["id"]])
    semi = await world.lesson(teacher, kind="semi_private", audience="all", capacity=2, title="Pair", startDate=world.in_days(4))
    [mrow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [semi["offering"]["id"]])
    past = await world.lesson(teacher, audience="all", capacity=8, title="Old clinic", startDate=world.in_days(2))
    [prow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [past["offering"]["id"]])
    noah = await world.junior(parent, "Noah", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [noah["id"]])
    await world.booked(parent, grow["id"], playerIds=[noah["id"]])
    await world.booked(parent, srow["id"], playerIds=[noah["id"]])
    await world.booked(parent, mrow["id"], playerIds=[noah["id"]])
    await world.booked(parent, prow["id"], playerIds=[noah["id"]])
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [prow["id"]])
    [pkg] = await db.db.query(
        "INSERT INTO packages (id, provider_id, name, credits, price_cents, kinds) VALUES ($1, $2, 'Ten pack', 10, 10000, '{private}') RETURNING id",
        ["pkg_student", teacher["providerId"]],
    )
    await db.db.query(
        "INSERT INTO package_purchases (id, package_id, provider_id, owner_user_id, kinds, credits_total, credits_used, status, duration_minutes)"
        " VALUES ('pp_live', $1, $2, $3, '{private}', 10, 4, 'active', 60),"
        " ('pp_spent', $1, $2, $3, '{private}', 10, 10, 'active', 60)",
        [pkg["id"], teacher["providerId"], parent["userId"]],
    )
    seen = await facts_svc.student_facts(db.db, teacher["providerId"], [noah["id"], "ply_missing"])
    assert [(s["title"], s["kind"]) for s in seen[noah["id"]]["sessions"]] == [("Clinic eight", "group"), ("Solo hour", "private"), ("Pair", "group")]
    assert [(p["id"], p["total"], p["used"]) for p in seen[noah["id"]]["packs"]] == [("pp_live", 10, 4)]
    assert seen[noah["id"]]["packs"][0]["durationMinutes"] == 60
    assert seen["ply_missing"] == {"sessions": [], "packs": [], "payments": []}


async def test_student_facts_payments_open_reported_and_shared(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Rosa Diaz")
    first = await world.lesson(teacher, audience="all", capacity=8, title="First clinic", startDate=world.in_days(2))
    [frow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [first["offering"]["id"]])
    second = await world.lesson(teacher, audience="all", capacity=8, title="Second clinic", startDate=world.in_days(3))
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [second["offering"]["id"]])
    noah = await world.junior(parent, "Noah", 2016)
    mia = await world.junior(parent, "Mia", 2018)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], mia["id"]]])
    await world.booked(parent, frow["id"], playerIds=[noah["id"]])
    await world.booked(parent, srow["id"], playerIds=[mia["id"]])
    await db.db.query(
        "INSERT INTO orders (id, payer_user_id, provider_id, kind, request_id) VALUES ('ord_shared', $1, $2, 'booking', 'req_shared')",
        [parent["userId"], teacher["providerId"]],
    )
    await db.db.query(
        "UPDATE bookings SET payment_status = 'due', pay_method = 'venmo', price_cents = 3000, order_id = 'ord_shared' WHERE session_id = ANY($1)",
        [[frow["id"], srow["id"]]],
    )
    camp = await world.camp(teacher, title="Summer Camp", audience="all")
    await world.registered(parent, camp, playerId=noah["id"])
    [reg] = await db.db.query(
        "SELECT id, player_id AS player FROM event_registrations WHERE event_id = $1 ORDER BY created_at, id LIMIT 1", [camp["event"]["id"]]
    )
    await db.db.query("UPDATE event_registrations SET payment_status = 'due', pay_method = 'venmo', price_cents = 5000 WHERE id = $1", [reg["id"]])
    seen = await facts_svc.student_facts(db.db, teacher["providerId"], [noah["id"], mia["id"]])
    [bill] = seen[mia["id"]]["payments"]
    assert bill["kind"] == "booking" and bill["registrationId"] is None and bill["bookingId"] is not None
    assert (bill["amountCents"], bill["reportedBy"]) == (3000, None)
    assert (bill["sentCents"], bill["sentMethod"]) == (None, None)
    assert sorted(bill["childNames"]) == ["Mia Diaz", "Noah Diaz"]
    assert bill["day"] == world.in_days(3)
    mine = {p["kind"]: p for p in seen[noah["id"]]["payments"]}
    assert mine["booking"]["day"] == world.in_days(2)
    assert mine["registration"]["registrationId"] == reg["id"] and mine["registration"]["amountCents"] == 5000
    await db.db.query("UPDATE bookings SET sent_method = 'venmo', sent_at = now(), sent_cents = 3000 WHERE session_id = $1", [frow["id"]])
    told = await facts_svc.student_facts(db.db, teacher["providerId"], [noah["id"]])
    [entry] = [p for p in told[noah["id"]]["payments"] if p["kind"] == "booking"]
    assert (entry["amountCents"], entry["reportedBy"]) == (0, "Rosa")
    assert (entry["sentCents"], entry["sentMethod"]) == (3000, "venmo")
    await db.db.query("UPDATE bookings SET sent_cents = 1000 WHERE session_id = $1", [frow["id"]])
    half = await facts_svc.student_facts(db.db, teacher["providerId"], [noah["id"]])
    [entry] = [p for p in half[noah["id"]]["payments"] if p["kind"] == "booking"]
    assert (entry["amountCents"], entry["reportedBy"]) == (2000, "Rosa")
    await db.db.query("UPDATE bookings SET not_received_at = now() WHERE session_id = $1", [frow["id"]])
    denied = await facts_svc.student_facts(db.db, teacher["providerId"], [noah["id"]])
    [entry] = [p for p in denied[noah["id"]]["payments"] if p["kind"] == "booking"]
    assert (entry["amountCents"], entry["reportedBy"]) == (3000, None)
