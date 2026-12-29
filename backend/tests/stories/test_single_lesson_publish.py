from uuid import uuid4

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people


async def _paid_coach(api: httpx.AsyncClient) -> tuple[dict, dict]:
    teacher, coach = await people.coach("Coach Alex")
    await people.pay_methods(api, coach)
    return teacher, coach


async def _publish(api: httpx.AsyncClient, coach: dict, **changes) -> dict:
    wish = {
        "kind": "group",
        "title": "Group lesson",
        "capacity": 4,
        "priceCents": 6000,
        "methods": ["venmo"],
        "startDate": world.in_days(1),
        "startTime": "22:30",
        "durationMinutes": 60,
        "slotsPerDay": 1,
        "allowOverlap": True,
        "holidays": "keep",
        **changes,
    }
    made = await api.post("/v1/coach/offerings", headers={**coach, "Idempotency-Key": uuid4().hex}, json=wish)
    assert made.status_code == 201, made.text[:300]
    return made.json()


async def test_publishes_paid_group_lesson_with_methods(api: httpx.AsyncClient) -> None:
    _, coach = await _paid_coach(api)
    made = await _publish(api, coach)
    assert made["offering"]["kind"] == "group" and made["offering"]["priceCents"] == 6000 and made["offering"]["methods"] == ["venmo"]
    assert made["sessionsCreated"] > 0


async def test_publishes_paid_private_lesson_with_methods(api: httpx.AsyncClient) -> None:
    _, coach = await _paid_coach(api)
    made = await _publish(api, coach, kind="private", title="Private lesson", capacity=1)
    assert made["offering"]["kind"] == "private" and made["offering"]["priceCents"] == 6000
    assert made["sessionsCreated"] > 0


async def test_coach_adds_picked_players_after_create(api: httpx.AsyncClient) -> None:
    teacher, coach = await _paid_coach(api)
    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Lee")
    [row] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    for person in (maya, sam):
        joined = await api.post("/v1/me/coaches", headers=await on_the_phone(person), json={"code": row["code"]})
        assert joined.status_code in (200, 201), joined.text[:300]
    made = await _publish(api, coach)
    assert made["sessionId"]
    for person in (maya, sam):
        added = await api.post(
            f"/v1/coach/sessions/{made['sessionId']}/players", headers=coach, json={"playerId": await people.player_id(person["userId"]), "allFuture": False}
        )
        assert added.status_code in (200, 201), added.text[:300]
    roster = await api.get(f"/v1/coach/sessions/{made['sessionId']}/roster", headers=coach)
    assert roster.status_code == 200, roster.text[:300]
    assert sorted(r["playerName"] for r in roster.json()["items"]) == ["Maya Chen", "Sam Lee"]


async def test_publishes_free_lesson_with_no_methods(api: httpx.AsyncClient) -> None:
    _, coach = await _paid_coach(api)
    made = await _publish(api, coach, priceCents=0, methods=[])
    assert made["offering"]["priceCents"] == 0 and made["offering"]["methods"] == []
    assert made["sessionsCreated"] > 0
