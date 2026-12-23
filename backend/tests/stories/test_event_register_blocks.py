import httpx

from app.core import db as _db
from app.core.db import tx
from app.domains.students.service.blocks import block_user
from tests import world
from tests.api.people import on_the_phone, refusal


async def _open_camp() -> tuple[dict, dict, dict]:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    camp = await world.camp(teacher, methods=["cash"], options=[{"label": "Whole camp", "priceCents": 30000}])
    person = await world.player()
    return teacher, camp, person


async def _register(api: httpx.AsyncClient, camp: dict, person: dict) -> httpx.Response:
    [mine] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [person["userId"]])
    return await api.post(
        f"/v1/events/{camp['event']['id']}/registrations",
        headers=await on_the_phone(person),
        json={"optionId": camp["options"][0]["id"], "playerId": mine["id"], "photoConsent": True, "method": "cash"},
    )


async def test_open_family_registers(api: httpx.AsyncClient) -> None:
    _, camp, person = await _open_camp()
    assert (await _register(api, camp, person)).status_code == 201


async def test_blocked_family_gets_the_same_403(api: httpx.AsyncClient) -> None:
    teacher, camp, person = await _open_camp()
    async with tx() as t:
        await block_user(t, teacher["userId"], person["userId"])
    first = await _register(api, camp, person)
    assert refusal(first) == (403, "forbidden", "blocked_pair"), first.text[:200]
    second = await _register(api, camp, person)
    assert (second.status_code, second.text[:200]) == (first.status_code, first.text[:200])


async def test_block_runs_both_directions(api: httpx.AsyncClient) -> None:
    teacher, camp, person = await _open_camp()
    async with tx() as t:
        await block_user(t, person["userId"], teacher["userId"])
    denied = await _register(api, camp, person)
    assert refusal(denied) == (403, "forbidden", "blocked_pair"), denied.text[:200]
