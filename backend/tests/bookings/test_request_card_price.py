from __future__ import annotations

from app.core import db
from app.domains.bookings.service import lesson_availability as availability_svc
from app.domains.bookings.service import lesson_requests as lesson_svc
from app.domains.todo.service import lesson_items as lesson_items_svc
from tests import world


async def test_request_card_price_only_while_open(database: db.Db) -> None:
    teacher = await world.coach("Pricy McGee")
    await db.db.query("UPDATE providers SET private_minutes = 60, rate_private_cents = 9000 WHERE id = $1", [teacher["providerId"]])
    payer = await world.player("Penny Wise")
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [payer["userId"]])
    availability = await availability_svc.read_availability(db.db, payer, teacher["providerId"], None)
    card = await lesson_svc.create_request(db.db, payer, teacher["providerId"], me["id"], "private", availability["version"])
    assert card["state"] == "open"
    assert card["priceCents"] == 9000
    await lesson_svc.add_to_waitlist(db.db, card["requestId"], card["version"])
    waiting = await lesson_svc.read_lesson_card(db.db, card["requestId"], "family")
    assert waiting["state"] == "waitlisted"
    assert waiting["priceCents"] == 9000
    declined = await lesson_svc.decline_request(db.db, card["requestId"], waiting["version"])
    assert declined["state"] == "declined"
    assert declined["priceCents"] is None
    todo = await lesson_items_svc.read_lesson_cards_many(db.db, [card["requestId"]], "coach")
    assert todo[card["requestId"]]["priceCents"] is None
