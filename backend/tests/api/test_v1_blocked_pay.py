import httpx

from app.core import db
from app.domains.bookings.schemas import NewBooking
from app.domains.bookings.service import booking as booking_svc
from app.domains.bookings.service import checkout as checkout_svc
from app.domains.bookings.service.checkout_quote import current_quote_for as booking_quote_for
from app.domains.events.service.sent import mark_registration_sent
from app.domains.settlement.service.settlement import apply_processor_event
from app.shared.names import first_name
from tests import world
from tests.api.people import on_the_phone


async def _held_booking(method: str = "card") -> tuple[dict, dict, dict, dict]:
    teacher = await world.coach()
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = 'acct_test', venmo_handle = 'alex-tennis' WHERE id = $1",
        [teacher["providerId"]],
    )
    parent = await world.player("Block Parent")
    junior = await world.junior(parent, "Block Kid", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    group = await world.lesson(teacher, audience="juniors", capacity=4, priceCents=5500, methods=["card", "venmo"])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [group["offering"]["id"]])
    done = await booking_svc.book(
        db.db, parent, NewBooking.model_validate({"sessionId": session["id"], "playerIds": [junior["id"]], "method": method}), "ord_block"
    )
    return teacher, parent, junior, done["booking"]


async def _settle(booking_id: str, tag: str) -> str:
    await checkout_svc.booking_checkout_url(db.db, booking_id)
    [payment] = await db.db.query("SELECT id, checkout_session_id FROM payments WHERE booking_id = $1", [booking_id])
    event = {
        "type": "checkout.completed",
        "paymentId": payment["id"],
        "paymentIntentId": f"pi_dev_{tag}",
        "card": {"id": "pm_block"},
        "sessionId": payment["checkout_session_id"],
    }
    assert await apply_processor_event(db.db, f"evt_{tag}", event, "dev") == "processed"
    return payment["id"]


async def _coach_first(teacher: dict) -> str:
    [row] = await db.db.query("SELECT display_name AS name FROM users WHERE id = $1", [teacher["userId"]])
    return first_name(row["name"])


async def test_coach_block_refuses_new_booking(api: httpx.AsyncClient) -> None:
    teacher, parent, _, booking = await _held_booking()
    await db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], parent["userId"]])
    payment_id = await _settle(booking["id"], "block_coach")
    [payment] = await db.db.query("SELECT status, quote_outcome FROM payments WHERE id = $1", [payment_id])
    assert payment["status"] == "canceled"
    assert payment["quote_outcome"]["reason"] == "blocked"
    [live] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [booking["id"]])
    assert live["status"] == "held"
    mine = await on_the_phone(parent)
    detail = (await api.get(f"/v1/bookings/{booking['id']}", headers=mine)).json()
    name = await _coach_first(teacher)
    assert detail["paymentStopped"]["reason"] == "blocked"
    assert detail["paymentStopped"]["lines"] == [f"You can’t book with {name}.", "Nothing was booked or charged."]


async def test_family_block_refuses_new_booking(api: httpx.AsyncClient) -> None:
    teacher, parent, _, booking = await _held_booking()
    [coach_user] = await db.db.query('SELECT user_id AS "userId" FROM providers WHERE id = $1', [teacher["providerId"]])
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [parent["userId"], coach_user["userId"]])
    payment_id = await _settle(booking["id"], "block_family")
    [payment] = await db.db.query("SELECT status, quote_outcome FROM payments WHERE id = $1", [payment_id])
    assert payment["status"] == "canceled"
    assert payment["quote_outcome"]["reason"] == "blocked"
    assert payment["quote_outcome"]["blockedText"].endswith("Unblock to book.")


async def test_old_bill_pays_through_block(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = 'acct_test', venmo_handle = 'alex-tennis' WHERE id = $1",
        [teacher["providerId"]],
    )
    person = await world.player("Old Bill")
    junior = await world.junior(person, "Old Kid", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    group = await world.lesson(teacher, priceCents=5000, methods=["card", "venmo"], audience="all")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    [mine] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [person["userId"]])
    made = await world.booked(person, session["id"], playerIds=[mine["id"], junior["id"]], method="venmo")
    oid = made["order"]["id"]
    await db.db.query("UPDATE bookings SET status = 'confirmed', payment_status = 'due' WHERE order_id = $1", [oid])
    await db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], person["userId"]])
    mine = await on_the_phone(person)
    checkout = await api.post(f"/v1/orders/{oid}/pay-by-card", headers={**mine, "Idempotency-Key": "old-bill-1"})
    assert checkout.status_code == 200, checkout.text[:200]
    rows = await db.db.query("SELECT id, checkout_session_id FROM payments WHERE order_id = $1 AND status = 'pending' ORDER BY created_at, id", [oid])
    payment = rows[0]
    event = {
        "type": "checkout.completed",
        "paymentId": payment["id"],
        "paymentIntentId": "pi_dev_oldbill",
        "card": {"id": "pm_oldbill"},
        "sessionId": payment["checkout_session_id"],
    }
    assert await apply_processor_event(db.db, "evt_oldbill", event, "dev", booking_quote_for) == "processed"
    [done] = await db.db.query("SELECT status FROM payments WHERE id = $1", [payment["id"]])
    assert done["status"] == "succeeded"


async def _held_registration(database: db.Db) -> tuple[dict, dict, str]:
    teacher = await world.coach()
    await database.query("UPDATE providers SET venmo_handle = 'coach-camp' WHERE id = $1", [teacher["providerId"]])
    person = await world.player("Camp Parent")
    camp = await world.camp(teacher, methods=["venmo"], options=[{"label": "Whole camp", "priceCents": 30000}])
    signed = await world.registered(person, camp)
    return teacher, person, signed["registration"]["id"]


async def test_mark_sent_allowed_for_old_bill(database: db.Db) -> None:
    teacher, person, registration_id = await _held_registration(database)
    await database.query("UPDATE event_registrations SET status = 'confirmed', payment_status = 'due' WHERE id = $1", [registration_id])
    await database.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], person["userId"]])
    await mark_registration_sent(database, registration_id, "venmo")
    [reg] = await database.query("SELECT sent_at AS sent FROM event_registrations WHERE id = $1", [registration_id])
    assert reg["sent"] is not None
