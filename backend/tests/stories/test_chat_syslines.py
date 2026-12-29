from datetime import timedelta
from uuid import uuid4

import httpx

from app.core import db
from app.domains.bookings.service.booking_updates import post_booking_moved_update
from tests import world
from tests.api.people import on_the_phone


def _once(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def test_junior_group_move_uses_kid_possessive_weekday(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    dave = await world.player("Dave Kim")
    noah = await world.junior(dave, "Noah Kim", 2016)
    await db.db.query("UPDATE players SET ntrp = 3.0 WHERE id = $1", [noah["id"]])
    await world.lesson(coach, title="Clinic", audience="juniors", capacity=4)
    [offering] = await db.db.query("SELECT id FROM offerings WHERE provider_id = $1", [coach["providerId"]])
    [session] = await db.db.query('SELECT id, starts_at AS "startsAt" FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1', [offering["id"]])
    booked = await api.post("/v1/bookings", headers=_once(await on_the_phone(dave)), json={"sessionId": session["id"], "playerIds": [noah["id"]]})
    assert booked.status_code == 201, booked.text[:200]
    dave_phone = await on_the_phone(dave)
    direct = (await api.post("/v1/threads", headers=_once(dave_phone), json={"providerId": coach["providerId"]})).json()["threadId"]

    [sess] = await db.db.query(
        'SELECT starts_at AS "startsAt", timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1',
        [session["id"]],
    )
    lite = {
        "id": booked.json()["booking"]["id"],
        "providerId": coach["providerId"],
        "playerId": noah["id"],
        "playerName": "Noah Kim",
        "bookedByUserId": dave["userId"],
    }
    session_info = {
        "providerId": coach["providerId"],
        "providerName": "Alex Rivera",
        "kind": "group",
        "title": "Clinic",
        "startsAt": sess["startsAt"],
        "timezone": sess["timezone"],
    }

    assert await post_booking_moved_update(db.db, lite, session_info, sess["startsAt"] - timedelta(hours=1)) is True
    bodies = await db.db.query(
        "SELECT audience, body FROM messages WHERE conversation_id = $1 AND kind = 'update' AND update_kind = 'booking_moved' ORDER BY created_at",
        [direct],
    )
    assert len(bodies) == 2
    others = next(b for b in bodies if b["audience"] == "others")
    assert others["body"].startswith("Alex moved Noah\u2019s ") and " group from " in others["body"] and others["body"].endswith(".")
    mine = next(b for b in bodies if b["audience"] == "coach")
    assert mine["body"].startswith("You moved Noah\u2019s spot in Clinic from ")
