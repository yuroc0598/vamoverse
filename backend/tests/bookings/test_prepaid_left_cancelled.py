from __future__ import annotations

from app.core import db
from app.domains.bookings.service import queries as booking_queries_svc
from tests import world


async def test_late_cancelled_prepaid_booking_shows_the_balance(database: db.Db) -> None:
    payer, booking_id = await _seeded_booking("Alex Rivera", "Prepaid Pam")
    await db.db.query("UPDATE bookings SET status = 'late_cancelled' WHERE id = $1", [booking_id])
    detail = await booking_queries_svc.get_booking_detail(db.db, payer, booking_id)
    assert detail["prepaidLessonsLeft"] == 9


async def test_live_booking_shows_the_balance_whatever_its_state(database: db.Db) -> None:
    payer, booking_id = await _seeded_booking("Lived Len", "Lived Lou")
    detail = await booking_queries_svc.get_booking_detail(db.db, payer, booking_id)
    assert detail["prepaidLessonsLeft"] == 9
    await db.db.query("UPDATE bookings SET payment_status = 'credit' WHERE id = $1", [booking_id])
    detail = await booking_queries_svc.get_booking_detail(db.db, payer, booking_id)
    assert detail["prepaidLessonsLeft"] == 9


async def _seeded_booking(coach_name: str, player_name: str) -> tuple[dict, str]:
    teacher = await world.coach(coach_name)
    await db.db.query(
        "UPDATE providers SET stripe_account_id = 'acct_test_w1_prepaid', charges_enabled = true,"
        " venmo_handle = 'coach', zelle_contact = 'coach@example.com' WHERE id = $1",
        [teacher["providerId"]],
    )
    group = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["venmo"], accepts_credits=True)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    payer = await world.player(player_name)
    made = await world.booked(payer, session["id"], method="venmo")
    booking_id = made["booking"]["id"]
    await db.db.query(
        "INSERT INTO packages (id, provider_id, name, credits, price_cents, kinds, duration_minutes) VALUES ($1, $2, 'Ten', 10, 80000, '{private}', 60)",
        [f"pkg_{booking_id[-8:]}", teacher["providerId"]],
    )
    await db.db.query(
        "INSERT INTO package_purchases (id, package_id, provider_id, owner_user_id, kinds, duration_minutes, credits_total, credits_used, status)"
        " VALUES ($1, $2, $3, $4, '{private}', 60, 10, 1, 'active')",
        [f"pkp_{booking_id[-8:]}", f"pkg_{booking_id[-8:]}", teacher["providerId"], payer["userId"]],
    )
    return payer, booking_id
