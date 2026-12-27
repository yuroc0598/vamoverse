from __future__ import annotations

from app.core import db
from app.core.db import tx
from app.core.errors import AppError
from app.domains.bookings.coach_schemas import AddPlayer
from app.domains.bookings.service import coach_sessions as coach_sessions_svc
from app.domains.bookings.service import invite_answers as invite_answers_svc
from app.domains.bookings.service.paid import on_booking_paid
from tests import world


async def _coach(name: str = "Alex Rivera") -> dict:
    teacher = await world.coach(name)
    await db.db.query(
        "UPDATE providers SET stripe_account_id = 'acct_test_w1_it', charges_enabled = true,"
        " venmo_handle = 'coach', zelle_contact = 'coach@example.com' WHERE id = $1",
        [teacher["providerId"]],
    )
    return teacher


_CLIENTS: set[tuple[str, str]] = set()


async def _invited(teacher: dict, payer: dict, session_id: str) -> str:
    key = (teacher["providerId"], payer["playerId"])
    if key not in _CLIENTS:
        group = await world.lesson(teacher, capacity=8, priceCents=0, startTime="09:00")
        [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
        await world.booked(payer, row["id"])
        _CLIENTS.add(key)
    placed = await coach_sessions_svc.add_player_to_session(db.db, teacher["providerId"], session_id, AddPlayer(player_id=payer["playerId"], all_future=False))
    return placed["results"][0]["bookingId"]


async def _session(teacher: dict, **kw: object) -> str:
    group = await world.lesson(teacher, capacity=8, priceCents=4000, methods=["card", "venmo", "zelle", "cash"], **kw)
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    return row["id"]


async def test_pick_keeps_the_invite_open(database: db.Db) -> None:
    teacher = await _coach()
    payer = await world.player("Invite Ivy")
    booking_id = await _invited(teacher, payer, await _session(teacher))
    out = await invite_answers_svc.accept_invites(db.db, payer, booking_id, None, False, "venmo", False)
    assert (out["confirmed"], out["checkoutUrl"], out["filledUp"]) == (0, None, 0)
    [row] = await db.db.query("SELECT status, pay_method FROM bookings WHERE id = $1", [booking_id])
    assert (row["status"], row["pay_method"]) == ("invited", "venmo")


async def test_sent_books_and_reports_together(database: db.Db) -> None:
    teacher = await _coach()
    payer = await world.player("Sent Sam")
    booking_id = await _invited(teacher, payer, await _session(teacher))
    out = await invite_answers_svc.accept_invites(db.db, payer, booking_id, None, False, "venmo", True)
    assert out["confirmed"] == 1
    [row] = await db.db.query('SELECT status, sent_method AS "m", sent_at AS "at" FROM bookings WHERE id = $1', [booking_id])
    assert (row["status"], row["m"], row["at"] is not None) == ("confirmed", "venmo", True)


async def test_sent_after_expiry_books_nothing(database: db.Db) -> None:
    teacher = await _coach()
    payer = await world.player("Late Lou")
    booking_id = await _invited(teacher, payer, await _session(teacher))
    await db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '1 minute' WHERE id = $1", [booking_id])
    try:
        await invite_answers_svc.accept_invites(db.db, payer, booking_id, None, False, "venmo", True)
    except AppError as error:
        assert error.details.get("reason") == "offer_expired"
    else:
        raise AssertionError("expected offer_expired")
    [row] = await db.db.query('SELECT status, sent_at AS "at" FROM bookings WHERE id = $1', [booking_id])
    assert row["at"] is None
    assert row["status"] == "invited"


async def test_cash_books_at_the_pick(database: db.Db) -> None:
    teacher = await _coach()
    payer = await world.player("Cash Cal")
    booking_id = await _invited(teacher, payer, await _session(teacher))
    out = await invite_answers_svc.accept_invites(db.db, payer, booking_id, None, False, "cash")
    assert out["confirmed"] == 1
    [row] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [booking_id])
    assert row["status"] == "confirmed"


async def test_confirm_all_picks_then_books(database: db.Db) -> None:
    teacher = await _coach("Series Sal")
    group = await world.lesson(teacher, capacity=8, priceCents=4000, methods=["venmo"], repeat_weekdays=[world.weekday_in(2)], end_date=world.in_days(9))
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 2", [group["offering"]["id"]])
    assert len(rows) == 2
    payer = await world.player("Series Sue")
    first = await _invited(teacher, payer, rows[0]["id"])
    second = await _invited(teacher, payer, rows[1]["id"])
    out = await invite_answers_svc.accept_invites(db.db, payer, first, None, True, "venmo", False)
    assert out["confirmed"] == 0
    [one] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [first])
    [two] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [second])
    assert (one["status"], two["status"]) == ("invited", "invited")
    out = await invite_answers_svc.accept_invites(db.db, payer, first, None, True, "venmo", True)
    assert out["confirmed"] == 2


async def test_prepaid_accept_books_at_once(database: db.Db) -> None:
    teacher = await _coach("Prepaid Pat")
    group = await world.lesson(teacher, kind="private", capacity=1, priceCents=4000, methods=["venmo", "cash"], accepts_credits=True)
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    payer = await world.player("Prepaid Pam")
    booking_id = await _invited(teacher, payer, row["id"])
    await db.db.query(
        "INSERT INTO packages (id, provider_id, name, credits, price_cents, kinds, duration_minutes) VALUES ($1, $2, 'Ten', 10, 80000, '{private}', 60)",
        [f"pkg_{booking_id[-8:]}", teacher["providerId"]],
    )
    await db.db.query(
        "INSERT INTO package_purchases (id, package_id, provider_id, owner_user_id, kinds, duration_minutes, credits_total, credits_used, status)"
        " VALUES ($1, $2, $3, $4, '{private}', 60, 10, 0, 'active')",
        [f"pkp_{booking_id[-8:]}", f"pkg_{booking_id[-8:]}", teacher["providerId"], payer["userId"]],
    )
    out = await invite_answers_svc.accept_invites(db.db, payer, booking_id, None, False, "cash", False, True)
    assert out["confirmed"] == 1
    [status] = await db.db.query("SELECT status, payment_status FROM bookings WHERE id = $1", [booking_id])
    assert (status["status"], status["payment_status"]) == ("confirmed", "credit")


async def test_paid_settle_on_a_dead_invite_refunds(database: db.Db) -> None:
    teacher = await _coach("Settle Sal")
    payer = await world.player("Settle Sue")
    booking_id = await _invited(teacher, payer, await _session(teacher))
    await db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '1 minute' WHERE id = $1", [booking_id])
    pay_id = f"pay_{booking_id[-8:]}"
    await db.db.query(
        "INSERT INTO payments (id, provider_id, payer_user_id, purpose, booking_id, amount_cents, mode, status, processor, idempotency_key)"
        " VALUES ($1, $2, $3, 'booking', $4, 4000, 'checkout', 'succeeded', 'dev', $5)",
        [pay_id, teacher["providerId"], payer["userId"], booking_id, f"key_{pay_id}"],
    )
    async with tx() as t:
        effects = await on_booking_paid(t, {"id": pay_id, "bookingId": booking_id, "amountCents": 4000, "payerUserId": payer["userId"]}, "paid")
    assert pay_id in effects["refunds"]
    [row] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [booking_id])
    assert row["status"] != "confirmed"
