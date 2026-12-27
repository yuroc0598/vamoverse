import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


async def _verified(teacher: world.Actor) -> None:
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])


async def _camps(api: httpx.AsyncClient, phone: dict[str, str], **limits: int) -> list[str]:
    answer = await api.get("/v1/search", headers=phone, params={"what": "camp", **limits})
    assert answer.status_code == 200, answer.text[:200]
    return [card["title"] for card in answer.json()["sessions"] if card["kind"] != "openTime"]


async def test_a_price_limit_works_for_camps_with_one_price(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await _verified(teacher)
    await world.camp(teacher, title="Small Camp", methods=["cash"], options=[{"label": "Whole camp", "priceCents": 4000}])
    await world.camp(teacher, title="Big Camp", methods=["cash"], options=[{"label": "Whole camp", "priceCents": 9000}])
    phone = await on_the_phone(await world.player("Sam Seeker"))
    assert sorted(await _camps(api, phone)) == ["Big Camp", "Small Camp"]
    assert await _camps(api, phone, maxPriceCents=5000) == ["Small Camp"]
    assert await _camps(api, phone, minPriceCents=5000) == ["Big Camp"]


async def test_a_price_limit_counts_all_days_of_a_camp_with_a_price_per_day(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await _verified(teacher)
    made = await world.camp(teacher, title="Day Camp", methods=["cash"], options=[{"label": "Whole camp", "priceCents": 6000}])
    await db.db.query("UPDATE events SET pricing_mode = 'per_day', price_per_day_cents = 2000 WHERE id = $1", [made["event"]["id"]])
    phone = await on_the_phone(await world.player("Sam Seeker"))
    assert await _camps(api, phone, maxPriceCents=6000) == ["Day Camp"]
    assert await _camps(api, phone, maxPriceCents=5900) == []
