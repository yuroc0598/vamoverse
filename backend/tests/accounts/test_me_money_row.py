from __future__ import annotations

from app.core import db
from app.domains.accounts.service.me import me_page
from app.domains.payments.service.ledger import money_ledger
from tests import world


def _money_line(page: dict) -> str | None:
    group = next(g for g in page["groups"] if g["key"] == "money")
    return group["rows"][0]["detail"]


async def _boxes(actor: dict) -> tuple[int, int]:
    book = await money_ledger(db.db, actor)
    assert not book["pendingIncomplete"]
    receive = sum(r["amountCents"] for r in book["pending"] if r["amountCents"] > 0)
    pay = sum(-r["amountCents"] for r in book["pending"] if r["amountCents"] < 0 and r["state"] != "sent" and not r["chargeAt"])
    return receive, pay


async def test_money_row_matches_money_boxes_for_all_four(database: db.Db) -> None:
    alex = await world.coach("Alex Rivera")
    sam = await world.coach("Sam Rivera")
    for coach, handle in ((alex, "alexrivera"), (sam, "samrivera")):
        await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = $2 WHERE id = $1", [coach["providerId"], handle])
    dave = await world.player("Dave Lee")
    maya = await world.player("Maya Chen")
    noah = await world.junior(dave, "Noah", 2016)
    leo = await world.junior(dave, "Leo", 2018)
    solo = await world.junior(maya, "Maya", 2016)
    for kid in (noah, leo, solo):
        await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [kid["id"]])
    camp = await world.camp(
        alex,
        title="Winter Junior Camp",
        audience="all",
        methods=["venmo"],
        schedule={"startDate": world.in_days(2), "endDate": world.in_days(3), "startTime": "09:00", "endTime": "12:00"},
        options=[{"label": "Whole camp", "priceCents": 15000}],
    )
    await world.registered(dave, camp, playerId=noah["id"])
    await world.registered(dave, camp, playerId=leo["id"])
    await db.db.query(
        "INSERT INTO orders (id, payer_user_id, provider_id, kind, request_id) VALUES ('ord_me', $1, $2, 'event', 'request_me')",
        [dave["userId"], alex["providerId"]],
    )
    await db.db.query(
        "UPDATE event_registrations SET order_id = 'ord_me', payment_status = 'due', pay_method = 'venmo', sent_method = 'venmo',"
        " sent_at = now(), sent_cents = 15000 WHERE event_id = $1",
        [camp["event"]["id"]],
    )
    lesson = await world.lesson(alex, audience="all", capacity=8, title="Private lesson", priceCents=12000, methods=["venmo"], startDate=world.in_days(4))
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    made = await world.booked(dave, srow["id"], playerIds=[noah["id"]])
    await db.db.query("UPDATE bookings SET payment_status = 'due', pay_method = 'venmo' WHERE id = $1", [made["booking"]["id"]])
    solo_lesson = await world.lesson(sam, audience="all", capacity=8, title="Private lesson", priceCents=11500, methods=["venmo"], startDate=world.in_days(4))
    [srow2] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [solo_lesson["offering"]["id"]])
    made2 = await world.booked(maya, srow2["id"], playerIds=[solo["id"]])
    await db.db.query("UPDATE bookings SET payment_status = 'due', pay_method = 'venmo' WHERE id = $1", [made2["booking"]["id"]])
    assert _money_line(await me_page(db.db, alex)) == "$420 to receive"
    assert _money_line(await me_page(db.db, sam)) == "$115 to receive"
    assert _money_line(await me_page(db.db, dave)) == "$120 to pay"
    assert _money_line(await me_page(db.db, maya)) == "$115 to pay"
    assert await _boxes(alex) == (42000, 0)
    assert await _boxes(sam) == (11500, 0)
    assert await _boxes(dave) == (0, 12000)
    assert await _boxes(maya) == (0, 11500)
