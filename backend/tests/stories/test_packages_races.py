import asyncio

import httpx
import pytest

from app.core import db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories.conftest import keyed
from tests.stories.people import card_coach

SOLD = "SELECT credits_total AS credits, status FROM package_purchases"


async def _pack(api: httpx.AsyncClient, coach: dict[str, str], **changes: object) -> str:
    wish = {"name": "Group pack", "credits": 4, "priceCents": 8000, "durationMinutes": None, "kinds": ["group"], **changes}
    saved = await api.post("/v1/coach/packages", headers=keyed(coach), json=wish)
    assert saved.status_code == 201, saved.text
    return saved.json()["id"]


async def _bought_while(api: httpx.AsyncClient, pack: str, change: str) -> httpx.Response:
    maya = await on_the_phone(await world.player("Maya Chen"))
    async with db.tx() as coach_is_changing:
        await coach_is_changing.query(f"UPDATE packages SET {change} WHERE id = $1", [pack])
        buying = asyncio.create_task(api.post(f"/v1/packages/{pack}/purchases", headers=keyed(maya), json={"method": "card"}))
        done, _ = await asyncio.wait({buying}, timeout=0.5)
        assert not done, "the purchase waits for the change"
    return await buying


@pytest.mark.parametrize(
    ("kinds", "minutes", "change", "expected"),
    [
        (["group"], None, "active = false", (404, "not_found", "Package not found.")),
        (["private"], 60, "duration_minutes = NULL", (409, "conflict", "This prepaid pack is no longer offered.")),
    ],
)
async def test_a_pack_that_changes_while_somebody_buys_it_is_not_sold(
    api: httpx.AsyncClient, kinds: list[str], minutes: int | None, change: str, expected: tuple[int, str, str]
) -> None:
    pack = await _pack(api, await card_coach(api), kinds=kinds, durationMinutes=minutes)
    answer = await _bought_while(api, pack, change)
    assert (*refusal(answer)[:2], answer.json()["error"]["message"]) == expected
    assert await db.db.query(SOLD) == []
    assert await db.db.query("SELECT 1 FROM payments") == []


async def test_what_is_sold_and_charged_are_the_terms_at_the_moment_of_the_purchase(api: httpx.AsyncClient) -> None:
    pack = await _pack(api, await card_coach(api))
    answer = await _bought_while(api, pack, "price_cents = 9500, credits = 6")
    assert answer.status_code == 201, answer.text
    assert await db.db.query(SOLD) == [{"credits": 6, "status": "pending"}]
    [payment] = await db.db.query("SELECT id, amount_cents AS cents FROM payments WHERE purpose = 'package'")
    assert payment["cents"] == 9500
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment["id"]})
    assert await db.db.query(SOLD) == [{"credits": 6, "status": "active"}]


async def test_a_pack_that_is_saved_five_times_at_once_exists_once(api: httpx.AsyncClient) -> None:
    coach = keyed(await card_coach(api))
    wish = {"name": "Group pack", "credits": 4, "priceCents": 8000, "durationMinutes": None, "kinds": ["group"]}
    answers = await asyncio.gather(*(api.post("/v1/coach/packages", headers=coach, json=wish) for _ in range(5)))
    [stored] = await db.db.query("SELECT id FROM packages")
    assert {answer.json()["id"] for answer in answers if answer.status_code == 201} == {stored["id"]}
    assert {refusal(answer)[2] for answer in answers if answer.status_code != 201} <= {"still_running"}
