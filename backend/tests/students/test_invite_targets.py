import re

from app.core import db
from app.core.db import Db
from app.domains.connections.service.follows import follow
from app.domains.students.service.invite_targets import invite_targets
from tests import world


async def test_invite_targets_show_place_price_and_when(database: Db) -> None:
    coach = await world.coach("Ingrid Invite")
    player = await world.player("Paul Prospect")
    lesson = await world.lesson(coach, kind="private", capacity=1, priceCents=0, audience="adults")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    await world.booked(player, session["id"])
    group = await world.lesson(coach, kind="group", capacity=6, priceCents=2500, title="Cardio Tennis", methods=["cash"], startTime="19:00")
    await db.db.query("UPDATE offerings SET location_name = 'Courtside' WHERE id = $1", [group["offering"]["id"]])
    camp = await world.camp(coach, methods=["cash"], options=[{"label": "Whole camp", "priceCents": 30000}])
    await db.db.query("UPDATE events SET location_name = 'Bay Club' WHERE id = $1", [camp["event"]["id"]])
    [mine] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [player["userId"]])
    assert coach["providerId"] is not None
    out = await invite_targets(db.db, {"providerId": coach["providerId"], "userId": coach["userId"]}, mine["id"])
    [cardio] = [g for g in out["groups"] if g["title"] == "Cardio Tennis"]
    assert cardio["place"] == "Courtside"
    assert cardio["priceText"] == "$25"
    assert re.match(r"^\w{3}, \w{3} \d{1,2} · \d{1,2}(?::\d{2})?–\d{1,2}(?::\d{2})? [AP]M$", cardio["whenText"])
    [camped] = [e for e in out["events"] if e["title"] == "Summer Camp"]
    assert camped["place"] == "Bay Club"
    assert camped["priceText"] == "$300"
    assert camped["whenText"] == camped["dateText"]
    assert out["private"]["place"] is None and out["private"]["whenText"] is None


async def test_invite_private_target_has_no_place_or_when(database: Db) -> None:
    coach = await world.coach("Pam Private")
    player = await world.player("Quinn Query")
    lesson = await world.lesson(coach, kind="private", capacity=1, priceCents=0, audience="adults")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    await world.booked(player, session["id"])
    assert coach["providerId"] is not None
    await db.db.query("UPDATE providers SET rate_private_cents = 7000, private_minutes = 60 WHERE id = $1", [coach["providerId"]])
    await db.db.query("INSERT INTO provider_hours (provider_id, weekday, start_time, end_time) VALUES ($1, 1, '09:00', '17:00')", [coach["providerId"]])
    await follow(db.db, coach, player["userId"], "tap")
    await follow(db.db, player, coach["userId"], "tap")
    [mine] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [player["userId"]])
    out = await invite_targets(db.db, {"providerId": coach["providerId"], "userId": coach["userId"]}, mine["id"])
    assert out["private"]["available"] is True
    assert out["private"]["priceText"] == "$70"
    assert out["private"]["place"] is None and out["private"]["whenText"] is None
