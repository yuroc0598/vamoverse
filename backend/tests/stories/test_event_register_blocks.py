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


async def test_junior_without_level_joins_leveled_camp(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    camp = await world.camp(
        teacher,
        methods=["cash"],
        audience="all",
        level={"tiers": ["intermediate", "advanced"]},
        options=[{"label": "Whole camp", "priceCents": 30000}],
    )
    parent = await world.player("Pat Parent")
    headers = await on_the_phone(parent)
    leveled = await world.junior(parent, "Noah Kim", 2015)
    await _db.db.query("UPDATE players SET tier = NULL WHERE id = $1", [leveled["id"]])
    [option_id] = [o["id"] for o in camp["options"]]
    junior = await api.post(
        f"/v1/events/{camp['event']['id']}/registrations",
        headers=headers,
        json={"optionId": option_id, "playerId": leveled["id"], "photoConsent": True, "method": "cash"},
    )
    assert junior.status_code == 201, junior.text[:300]
    assert junior.json()["registration"]["status"] == "confirmed"
    [mine] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    await _db.db.query("UPDATE players SET tier = NULL, utr_singles = NULL, utr_doubles = NULL, ntrp = NULL, wtn = NULL WHERE id = $1", [mine["id"]])
    adult = await api.post(
        f"/v1/events/{camp['event']['id']}/registrations",
        headers=headers,
        json={"optionId": option_id, "playerId": mine["id"], "photoConsent": True, "method": "cash"},
    )
    assert refusal(adult) == (403, "forbidden", "level_required"), adult.text[:200]
    leo = await world.junior(parent, "Leo Kim", 2016)
    await _db.db.query("UPDATE players SET tier = 'beginner' WHERE id = $1", [leo["id"]])
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [mine["id"]])
    wrong_level = await api.post(
        f"/v1/events/{camp['event']['id']}/registrations",
        headers=headers,
        json={"optionId": option_id, "playerId": leo["id"], "photoConsent": True, "method": "cash"},
    )
    assert refusal(wrong_level) == (403, "forbidden", "tier_not_allowed"), wrong_level.text[:200]


async def test_level_refusal_names_player_and_need(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    camp = await world.camp(
        teacher,
        methods=["cash"],
        audience="all",
        level={"tiers": ["intermediate", "advanced"]},
        options=[{"label": "Whole camp", "priceCents": 30000}],
    )
    rated = await world.camp(
        teacher,
        methods=["cash"],
        audience="all",
        level={"system": "utr", "min": 3, "max": 6},
        options=[{"label": "Whole camp", "priceCents": 30000}],
    )
    parent = await world.player("Pat Parent")
    headers = await on_the_phone(parent)
    [option_id] = [o["id"] for o in camp["options"]]
    [rated_option_id] = [o["id"] for o in rated["options"]]
    taylor = await world.junior(parent, "Taylor Kim", 2015)
    await _db.db.query("UPDATE players SET tier = 'beginner' WHERE id = $1", [taylor["id"]])
    child = await api.post(
        f"/v1/events/{camp['event']['id']}/registrations",
        headers=headers,
        json={"optionId": option_id, "playerId": taylor["id"], "photoConsent": True, "method": "cash"},
    )
    assert child.json()["error"]["message"] == "Taylor is a Beginner; this one is for Intermediate and Advanced."
    [mine] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    await _db.db.query("UPDATE players SET tier = 'beginner' WHERE id = $1", [mine["id"]])
    adult = await api.post(
        f"/v1/events/{camp['event']['id']}/registrations",
        headers=headers,
        json={"optionId": option_id, "playerId": mine["id"], "photoConsent": True, "method": "cash"},
    )
    assert adult.json()["error"]["message"] == "You’re a Beginner; this one is for Intermediate and Advanced."
    unrated = await api.post(
        f"/v1/events/{rated['event']['id']}/registrations",
        headers=headers,
        json={"optionId": rated_option_id, "playerId": taylor["id"], "photoConsent": True, "method": "cash"},
    )
    assert unrated.json()["error"]["message"] == "Taylor is a Beginner; this one is for UTR 3–6."
    strict = await world.camp(
        teacher,
        methods=["cash"],
        audience="all",
        level={"system": "utr", "min": 6, "max": 8},
        options=[{"label": "Whole camp", "priceCents": 30000}],
    )
    [strict_option_id] = [o["id"] for o in strict["options"]]
    noah = await world.junior(parent, "Noah Kim", 2014)
    await _db.db.query("UPDATE players SET tier = 'intermediate', utr_singles = 4.5 WHERE id = $1", [noah["id"]])
    outside = await api.post(
        f"/v1/events/{strict['event']['id']}/registrations",
        headers=headers,
        json={"optionId": strict_option_id, "playerId": noah["id"], "photoConsent": True, "method": "cash"},
    )
    assert outside.json()["error"]["message"] == "Noah has UTR 4.5; this one is for UTR 6–8."
