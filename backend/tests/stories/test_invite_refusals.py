from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.stories import people


async def _client_player(api: httpx.AsyncClient, teacher: dict, name: str = "Maya Chen") -> str:
    person, _ = await people.player(name)
    await people.make_client(api, teacher, person)
    [row] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [person["userId"]])
    return row["id"]


async def _invites(api: httpx.AsyncClient, thead: dict, body: dict) -> httpx.Response:
    return await api.post("/v1/coach/invites", headers={**thead, "Idempotency-Key": uuid4().hex}, json=body, timeout=120.0)


async def test_invite_missing_lesson_or_camp_is_404(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    player_id = await _client_player(api, teacher)
    missing_lesson = await _invites(api, thead, {"playerIds": [player_id], "offeringId": "off_missing"})
    assert missing_lesson.status_code == 404, missing_lesson.text[:300]
    assert missing_lesson.json()["error"]["message"] == "Lesson not found."
    missing_camp = await _invites(api, thead, {"playerIds": [player_id], "eventId": "evt_missing"})
    assert missing_camp.status_code == 404, missing_camp.text[:300]
    assert missing_camp.json()["error"]["message"] == "Camp not found."


async def test_invite_non_client_is_404(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    lesson = await world.lesson(teacher, title="Drills", startDate=world.in_days(3))
    stranger, _ = await people.player("Stranger Chen")
    [player_id] = await database.query("SELECT id FROM players WHERE user_id = $1", [stranger["userId"]])
    refused = await _invites(api, thead, {"playerIds": [player_id["id"]], "offeringId": lesson["offering"]["id"]})
    assert refused.status_code == 404, refused.text[:300]
    assert refused.json()["error"]["message"] == "Student not found."


async def test_invite_sends_once_per_day_per_family(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    player_id = await _client_player(api, teacher)
    lesson = await world.lesson(teacher, title="Drills", startDate=world.in_days(3))
    first = await _invites(api, thead, {"playerIds": [player_id], "offeringId": lesson["offering"]["id"]})
    assert first.status_code == 201, first.text[:300]
    assert (first.json()["sent"], first.json()["skipped"]) == (1, [])
    second = await _invites(api, thead, {"playerIds": [player_id], "offeringId": lesson["offering"]["id"]})
    assert second.status_code == 201, second.text[:300]
    assert second.json()["sent"] == 0
    assert len(second.json()["skipped"]) == 1


async def test_invite_to_camp_event(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    player_id = await _client_player(api, teacher)
    made = await world.camp(teacher)
    sent = await _invites(api, thead, {"playerIds": [player_id], "eventId": made["event"]["id"]})
    assert sent.status_code == 201, sent.text[:300]
    assert sent.json()["sent"] == 1


async def test_invite_skips_blocked_silently(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    person, _ = await people.player("Maya Chen")
    await people.make_client(api, teacher, person)
    [player_id] = await database.query("SELECT id FROM players WHERE user_id = $1", [person["userId"]])
    await database.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], person["userId"]])
    lesson = await world.lesson(teacher, title="Drills", startDate=world.in_days(3))
    sent = await _invites(api, thead, {"playerIds": [player_id["id"]], "offeringId": lesson["offering"]["id"]})
    assert sent.status_code == 201, sent.text[:300]
    assert (sent.json()["sent"], sent.json()["skipped"]) == (0, [])
