from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


async def _search(api: httpx.AsyncClient, phone: dict[str, str], query: str) -> list[dict]:
    found = (await api.post("/v1/people/search", headers=phone, json={"query": query})).json()
    return found["results"]


async def test_hitter_roles_read_paid_hitter(api: httpx.AsyncClient) -> None:
    seeker = await on_the_phone(await world.player("Sam Seeker"))
    hitter = await world.coach("Hal Hitter")
    both = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET offers_coaching = false, offers_hitting = true WHERE id = $1", [hitter["providerId"]])
    await db.db.query("UPDATE providers SET offers_hitting = true WHERE id = $1", [both["providerId"]])
    [hal] = [r for r in await _search(api, seeker, "Hal Hitter") if r["name"] == "Hal Hitter"]
    assert hal["roleLabel"] == "Paid hitter"
    [alex] = [r for r in await _search(api, seeker, "Alex Rivera") if r["name"] == "Alex Rivera"]
    assert alex["roleLabel"] == "Coach · Paid hitter"


async def test_coach_only_role_unchanged(api: httpx.AsyncClient) -> None:
    seeker = await on_the_phone(await world.player("Sam Seeker"))
    await world.coach("Alex Rivera")
    [alex] = [r for r in await _search(api, seeker, "Alex Rivera") if r["name"] == "Alex Rivera"]
    assert alex["roleLabel"] == "Coach"


async def test_area_names_the_club(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    coach_phone = await on_the_phone(teacher)
    created = await api.post("/v1/coach/courts", headers={**coach_phone, "Idempotency-Key": uuid4().hex}, json={"name": "Fremont Tennis Center"})
    assert created.status_code == 201, created.text[:200]
    seeker = await on_the_phone(await world.player("Sam Seeker"))
    [alex] = [r for r in await _search(api, seeker, "Alex Rivera") if r["name"] == "Alex Rivera"]
    assert alex["area"] == "Fremont Tennis Center"
    [sam] = [r for r in await _search(api, coach_phone, "Sam Seeker") if r["name"] == "Sam Seeker"]
    assert sam["area"] is None


async def test_area_falls_back_from_club_to_city_to_nothing(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    coach_phone = await on_the_phone(teacher)
    created = await api.post("/v1/coach/courts", headers={**coach_phone, "Idempotency-Key": uuid4().hex}, json={"name": "Fremont Tennis Center"})
    assert created.status_code == 201, created.text[:200]
    stranger = await on_the_phone(await world.player("Sam Seeker"))

    async def area() -> object:
        [alex] = [r for r in await _search(api, stranger, "Alex Rivera") if r["name"] == "Alex Rivera"]
        return alex["area"], alex["city"]

    club, city = await area()
    assert club == "Fremont Tennis Center"
    await api.patch("/v1/me/profile-visibility", headers=coach_phone, json={"homeCourts": False})
    assert await area() == (city, city)
    await api.patch("/v1/me/profile-visibility", headers=coach_phone, json={"city": False})
    assert await area() == (None, None)
