from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone

_WEEK = [{"weekday": day, "startTime": "08:00", "endTime": "20:00"} for day in range(7)]


async def _coach(api: httpx.AsyncClient, name: str) -> tuple[dict, str]:
    teacher = await world.coach(name)
    assert teacher["providerId"] is not None
    phone = await on_the_phone(teacher)
    court = (await api.post("/v1/coach/courts", headers={**phone, "Idempotency-Key": uuid4().hex}, json={"name": "Center"})).json()
    await api.patch("/v1/coach/settings", headers=phone, json={"privateMinutes": 60, "ratePrivateCents": 8000})
    week = [{**h, "courtId": court["id"]} for h in _WEEK]
    kept = await api.put("/v1/coach/hours", headers=phone, json={"hours": week, "gapMinutes": 0})
    assert kept.status_code == 200, kept.text[:200]
    [row] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    return teacher, row["slug"]


async def _block_user(blocker: str, blocked: str) -> None:
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [blocker, blocked])


async def _unblock_user(blocker: str, blocked: str) -> None:
    await db.db.query("DELETE FROM user_blocks WHERE blocker_user_id = $1 AND blocked_user_id = $2", [blocker, blocked])


async def _coaches(api: httpx.AsyncClient, phone: dict[str, str]) -> list[str]:
    found = await api.get("/v1/coaches", headers=phone, params={"query": "Alex Block"})
    assert found.status_code == 200, found.text[:200]
    return [c["name"] for c in found.json()["items"]]


async def test_coaches_list_hides_blocked_both_kinds(api: httpx.AsyncClient) -> None:
    teacher, _ = await _coach(api, "Alex Block")
    dave = await world.player("Dave Kim")
    sam = await on_the_phone(await world.player("Sam Okafor"))
    mine = await on_the_phone(dave)
    assert "Alex Block" in await _coaches(api, mine)
    await _block_user(dave["userId"], teacher["userId"])
    assert "Alex Block" not in await _coaches(api, mine)
    assert "Alex Block" in await _coaches(api, sam)
    await _unblock_user(dave["userId"], teacher["userId"])
    assert "Alex Block" in await _coaches(api, mine)
    assert teacher["providerId"] is not None
    await db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], dave["userId"]])
    assert "Alex Block" not in await _coaches(api, mine)
    assert "Alex Block" in await _coaches(api, sam)
    await db.db.query("DELETE FROM provider_blocks WHERE provider_id = $1 AND user_id = $2", [teacher["providerId"], dave["userId"]])
    assert "Alex Block" in await _coaches(api, mine)


async def test_sessions_list_hides_blocked_coach(api: httpx.AsyncClient) -> None:
    teacher, _ = await _coach(api, "Alex Block")
    await world.lesson(teacher, title="Blocked Clinic", capacity=8)
    dave = await world.player("Dave Kim")
    sam = await on_the_phone(await world.player("Sam Okafor"))
    mine = await on_the_phone(dave)

    async def _titles(phone: dict[str, str]) -> list[str]:
        found = await api.get("/v1/sessions", headers=phone, params={"query": "Blocked Clinic"})
        assert found.status_code == 200, found.text[:200]
        return [c["title"] for c in found.json()["items"]]

    assert "Blocked Clinic" in await _titles(mine)
    await _block_user(dave["userId"], teacher["userId"])
    assert "Blocked Clinic" not in await _titles(mine)
    assert "Blocked Clinic" in await _titles(sam)
    await _unblock_user(dave["userId"], teacher["userId"])
    assert "Blocked Clinic" in await _titles(mine)


async def test_coach_page_opens_when_blocked_without_ask(api: httpx.AsyncClient) -> None:
    teacher, slug = await _coach(api, "Alex Block")
    dave = await world.player("Dave Kim")
    sam = await on_the_phone(await world.player("Sam Okafor"))
    mine = await on_the_phone(dave)
    page = await api.get(f"/v1/coaches/{slug}", headers=mine)
    assert page.status_code == 200, page.text[:200]
    assert page.json()["ask"] is not None
    assert (await api.get("/v1/coaches/no-such-coach-xyz", headers=mine)).status_code == 404
    await _block_user(dave["userId"], teacher["userId"])
    blocked = await api.get(f"/v1/coaches/{slug}", headers=mine)
    assert blocked.status_code == 200, blocked.text[:200]
    assert blocked.json()["ask"] is None
    assert blocked.json()["provider"]["displayName"] == "Alex Block"
    sam_page = await api.get(f"/v1/coaches/{slug}", headers=sam)
    assert sam_page.status_code == 200 and sam_page.json()["ask"] is not None
    await _unblock_user(dave["userId"], teacher["userId"])
    reopened = await api.get(f"/v1/coaches/{slug}", headers=mine)
    assert reopened.status_code == 200 and reopened.json()["ask"] is not None
    assert teacher["providerId"] is not None
    await db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], dave["userId"]])
    coach_blocked = await api.get(f"/v1/coaches/{slug}", headers=mine)
    assert coach_blocked.status_code == 200, coach_blocked.text[:200]
    assert coach_blocked.json()["ask"] is None
    await db.db.query("DELETE FROM provider_blocks WHERE provider_id = $1 AND user_id = $2", [teacher["providerId"], dave["userId"]])
    assert (await api.get(f"/v1/coaches/{slug}", headers=mine)).status_code == 200


async def test_search_hides_blocked_coach_cards_and_slots(api: httpx.AsyncClient) -> None:
    teacher, _ = await _coach(api, "Alex Block")
    await world.lesson(teacher, title="Blocked Clinic", capacity=8)
    dave = await world.player("Dave Kim")
    sam = await on_the_phone(await world.player("Sam Okafor"))
    mine = await on_the_phone(dave)

    async def _mine(phone: dict[str, str]) -> list[dict]:
        found = await api.get("/v1/search", headers=phone, params={"q": "Alex Block"})
        assert found.status_code == 200, found.text[:200]
        return [c for c in found.json()["sessions"] if c.get("providerName") == "Alex Block"]

    before = await _mine(mine)
    assert {c["kind"] for c in before} >= {"session", "openTime"}
    await _block_user(dave["userId"], teacher["userId"])
    assert await _mine(mine) == []
    assert await _mine(sam) != []
    await _unblock_user(dave["userId"], teacher["userId"])
    assert {c["kind"] for c in await _mine(mine)} >= {"session", "openTime"}
