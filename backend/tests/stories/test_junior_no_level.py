from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _leveled_class(api: httpx.AsyncClient, audience: str = "juniors") -> tuple[str, dict[str, str], str]:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Kim")
    junior = await world.junior(parent, "Taylor Kim", 2016)
    lesson = await world.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["cash"], audience=audience, startTime="18:00")
    await db.db.query("UPDATE offerings SET level_tiers = '{advanced}' WHERE id = $1", [lesson["offering"]["id"]])
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    return rows[0]["id"], await on_the_phone(parent), junior["id"]


async def test_junior_without_level_books_a_leveled_class_directly(api: httpx.AsyncClient) -> None:
    session_id, mine, kid = await _leveled_class(api)
    made = await api.post(
        "/v1/bookings",
        headers={**keyed(mine), "Idempotency-Key": uuid4().hex},
        json={"sessionId": session_id, "playerIds": [kid], "method": "cash"},
    )
    assert made.status_code == 201, made.text[:300]
    assert made.json()["booking"]["status"] == "confirmed"


async def test_adult_without_level_is_still_asked_for_it(api: httpx.AsyncClient) -> None:
    session_id, _, _ = await _leveled_class(api, "adults")
    adult = await world.player("Lee Park")
    await db.db.query("UPDATE players SET tier = NULL, utr_singles = NULL, utr_doubles = NULL, ntrp = NULL, wtn = NULL WHERE id = $1", [adult["playerId"]])
    mine = await on_the_phone(adult)
    refused = await api.post(
        "/v1/bookings",
        headers={**keyed(mine), "Idempotency-Key": uuid4().hex},
        json={"sessionId": session_id, "playerIds": [adult["playerId"]], "method": "cash"},
    )
    assert refused.status_code == 403, refused.text[:300]
    assert refused.json()["error"]["details"]["reason"] == "level_required"


async def test_rated_junior_outside_the_range_still_asks_first(api: httpx.AsyncClient) -> None:
    session_id, mine, kid = await _leveled_class(api)
    await db.db.query("UPDATE players SET tier = 'intermediate', utr_singles = 9 WHERE id = $1", [kid])
    await db.db.query(
        "UPDATE offerings SET level_system = 'utr', level_min = 3, level_max = 6 WHERE id = (SELECT offering_id FROM sessions WHERE id = $1)", [session_id]
    )
    asked = await api.post(
        "/v1/bookings",
        headers={**keyed(mine), "Idempotency-Key": uuid4().hex},
        json={"sessionId": session_id, "requestPlayerIds": [kid], "method": "cash"},
    )
    assert asked.status_code == 201, asked.text[:300]
    assert asked.json()["requested"][0]["status"] == "requested"


async def test_tiered_but_unrated_junior_books_a_rated_class_directly(api: httpx.AsyncClient) -> None:
    session_id, mine, kid = await _leveled_class(api)
    await db.db.query("UPDATE players SET tier = 'beginner' WHERE id = $1", [kid])
    await db.db.query(
        "UPDATE offerings SET level_system = 'utr', level_min = 3, level_max = 6 WHERE id = (SELECT offering_id FROM sessions WHERE id = $1)", [session_id]
    )
    made = await api.post(
        "/v1/bookings",
        headers={**keyed(mine), "Idempotency-Key": uuid4().hex},
        json={"sessionId": session_id, "playerIds": [kid], "method": "cash"},
    )
    assert made.status_code == 201, made.text[:300]
    assert made.json()["booking"]["status"] == "confirmed"
