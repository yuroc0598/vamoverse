from uuid import uuid4

import httpx

from app.core import db, settings
from tests.api.people import on_the_phone, refusal
from tests.stories import people
from tests.stories.conftest import keyed


async def _code(api: httpx.AsyncClient, thead: dict) -> str:
    page = await api.get("/v1/coach/invite-page", headers=thead, timeout=120.0)
    assert page.status_code == 200, page.text[:200]
    return page.json()["inviteUrl"].split("invite=")[-1]


async def _join(api: httpx.AsyncClient, person: dict, code: str) -> httpx.Response:
    return await api.post(
        "/v1/me/coaches",
        headers={**keyed(await on_the_phone(person)), "Idempotency-Key": uuid4().hex},
        json={"code": code},
        timeout=120.0,
    )


async def test_join_with_bad_code_is_refused(api: httpx.AsyncClient, database: db.Db) -> None:
    person, _ = await people.player("Maya Chen")
    refused = await _join(api, person, "nope")
    assert refusal(refused)[0:2] == (403, "forbidden"), refused.text[:300]
    assert refused.json()["error"]["message"] == "Ask the coach for their invite link."


async def test_join_archived_coach_is_rejoin_refused(api: httpx.AsyncClient, database: db.Db) -> None:
    _, thead = await people.coach()
    person, _ = await people.player("Maya Chen")
    code = await _code(api, thead)
    first = await _join(api, person, code)
    assert first.status_code == 201, first.text[:300]
    [player_id] = await database.query("SELECT id FROM players WHERE user_id = $1", [person["userId"]])
    archived = await api.patch(f"/v1/coach/clients/{player_id['id']}", headers=thead, json={"status": "archived"}, timeout=120.0)
    assert archived.status_code == 204, archived.text[:300]
    again = await _join(api, person, code)
    assert again.status_code == 403, again.text[:300]
    assert again.json()["error"]["message"] == "Book with Alex Rivera to start again."


async def test_join_blocked_provider_is_refused(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    person, _ = await people.player("Maya Chen")
    await database.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], person["userId"]])
    refused = await _join(api, person, await _code(api, thead))
    assert refusal(refused) == (403, "forbidden", "blocked_pair"), refused.text[:300]


async def test_join_coach_user_blocked_by_player_is_refused(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    person, _ = await people.player("Maya Chen")
    await database.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [person["userId"], teacher["userId"]])
    refused = await _join(api, person, await _code(api, thead))
    assert refusal(refused) == (403, "forbidden", "blocked_pair"), refused.text[:300]


async def test_join_skips_pair_check_when_reports_off(api: httpx.AsyncClient, database: db.Db) -> None:

    teacher, thead = await people.coach()
    person, _ = await people.player("Maya Chen")
    await database.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [person["userId"], teacher["userId"]])
    settings.override({"VAMO_REPORT_V3": "0"})
    try:
        joined = await _join(api, person, await _code(api, thead))
    finally:
        settings.override(None)
    assert joined.status_code == 201, joined.text[:300]


async def test_join_provider_blocked_with_reports_off_is_refused(api: httpx.AsyncClient, database: db.Db) -> None:

    teacher, thead = await people.coach()
    person, _ = await people.player("Maya Chen")
    await database.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], person["userId"]])
    settings.override({"VAMO_REPORT_V3": "0"})
    try:
        refused = await _join(api, person, await _code(api, thead))
    finally:
        settings.override(None)
    assert refusal(refused) == (403, "forbidden", "blocked_pair"), refused.text[:300]
