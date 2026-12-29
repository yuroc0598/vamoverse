from datetime import datetime

from app.core import clock
from app.core import db as _db
from tests import world
from tests.world import in_days


async def test_camp_signup_follows_the_business_clock(database):
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    event = await world.camp(teacher)
    early = await world.player("Maya Chen")
    clock.pin(datetime.fromisoformat(f"{in_days(1)}T09:00:00+00:00"))
    try:
        made = await world.registered(early, event)
    finally:
        clock.pin(None)
    assert made["registration"]["status"] == "confirmed"
    assert await _db.db.query("SELECT kind, source_id AS source FROM chat_first_join WHERE user_id = $1", [early["userId"]]) == [
        {"kind": "event", "source": event["event"]["id"]}
    ]
    late = await world.player("Sam Okafor")
    clock.pin(datetime.fromisoformat(f"{in_days(5)}T09:00:00+00:00"))
    try:
        refused = None
        try:
            await world.registered(late, event)
        except Exception as error:
            refused = str(error)
    finally:
        clock.pin(None)
    assert refused is not None and "already started" in refused
    assert await _db.db.query("SELECT kind FROM chat_first_join WHERE user_id = $1", [late["userId"]]) == []
