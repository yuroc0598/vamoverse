from typing import Any

from app.core import db
from app.core.db import Db, tx
from app.domains.bookings.schemas import NewBooking
from app.domains.bookings.service import booking as booking_svc
from app.domains.bookings.service import checkout
from app.domains.bookings.service.blocks import end_everything_between
from app.domains.bookings.service.records import add_effects, no_effects
from app.domains.students.service import blocking
from app.domains.students.service.blocks import block_user
from tests import world


async def _card_coach(name: str = "Coach Paid") -> Any:
    teacher = await world.coach(name)
    await db.db.query(
        "UPDATE providers SET stripe_account_id = $2, charges_enabled = true WHERE id = $1",
        [teacher["providerId"], "acct_test_block"],
    )
    return teacher


async def _held_booking(teacher: Any, payer: Any) -> str:
    group = await world.lesson(teacher, priceCents=4000, methods=["card"], capacity=8)
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    made = await booking_svc.book(db.db, payer, NewBooking(session_id=row["id"], method="card"), "block-" + row["id"])
    return made["booking"]["id"]


async def test_block_user_ends_follows(database: Db) -> None:
    first = await world.player("Ann Ray")
    second = await world.player("Bob Ray")
    async with tx() as t:
        await t.query("INSERT INTO follows (follower_user_id, followed_user_id, source) VALUES ($1, $2, 'tap')", [first["userId"], second["userId"]])
        assert await block_user(t, first["userId"], second["userId"]) is None
    assert await db.db.query("SELECT 1 FROM follows WHERE follower_user_id = $1", [first["userId"]]) == []


async def test_coach_block_closes_the_open_payment_page(database: Db) -> None:
    coach = await _card_coach()
    player = await world.player("Pat Pays")
    booking_id = await _held_booking(coach, player)
    await checkout.booking_checkout_url(db.db, booking_id)
    [pay] = await db.db.query("SELECT id, checkout_session_id FROM payments WHERE booking_id = $1 AND status = 'pending' AND mode = 'checkout'", [booking_id])
    async with tx() as t:
        effects = await blocking.block(t, coach["providerId"], player["userId"])
    assert pay["checkout_session_id"] in (effects.get("checkouts") or [])
    [row] = await db.db.query("SELECT status FROM payments WHERE id = $1", [pay["id"]])
    assert row["status"] == "canceled"


async def test_family_block_ends_open_items_and_pages(database: Db) -> None:
    coach = await _card_coach("Coach Gets Blocked")
    family = await world.player("Fay Blocks")
    booking_id = await _held_booking(coach, family)
    await checkout.booking_checkout_url(db.db, booking_id)
    [pay] = await db.db.query("SELECT id, checkout_session_id FROM payments WHERE booking_id = $1 AND status = 'pending' AND mode = 'checkout'", [booking_id])
    async with tx() as t:
        await block_user(t, family["userId"], coach["userId"])
        ended = await end_everything_between(t, family["userId"], coach["userId"])
    effects = add_effects(no_effects(), ended["effects"])
    if ended["pages"]:
        effects["checkouts"] = [*(effects.get("checkouts") or []), *ended["pages"]]
    assert pay["checkout_session_id"] in (effects.get("checkouts") or [])
    [row] = await db.db.query("SELECT status FROM payments WHERE id = $1", [pay["id"]])
    assert row["status"] == "canceled"
    [booking] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [booking_id])
    assert booking["status"] in ("declined", "expired")
