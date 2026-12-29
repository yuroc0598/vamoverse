import httpx

from app.core import db as _db
from tests import world
from tests.stories import people
from tests.stories.conftest import business_at


async def _coach(api: httpx.AsyncClient) -> tuple[dict, dict]:
    teacher, coach = await people.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    await people.pay_methods(api, coach)
    return teacher, coach


async def _all(api: httpx.AsyncClient, coach: dict) -> dict:
    listed = await api.get("/v1/coach/offerings", headers=coach, params={"kind": "lessons"})
    assert listed.status_code == 200, listed.text[:200]
    return listed.json()


async def test_rows_carry_type_lesson_type_start_year_and_income_last(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach(api)
    await world.lesson(teacher, kind="private", title="Private lesson", capacity=1, priceCents=9000, methods=["venmo"], startDate=world.in_days(3))
    await world.lesson(teacher, kind="group", title="Saturday Clinic", capacity=4, priceCents=3000, methods=["venmo"], startDate=world.in_days(4))
    body = await _all(api, coach)
    assert body["past"] == []
    by_title = {i["title"]: i for i in body["current"]}
    assert by_title["Private lesson"]["type"] == "offering" and by_title["Private lesson"]["lessonType"] == "private"
    assert by_title["Private lesson"]["startYear"] == int(world.in_days(3)[:4])
    assert by_title["Saturday Clinic"]["lessonType"] == "group"
    assert sorted(i["lessonType"] for i in body["current"]) == ["group", "private"]
    for item in body["current"]:
        assert list(item.keys())[-4:] == ["type", "lessonType", "startYear", "hasIncome"]
    assert sorted(body.keys()) == ["current", "past"]


async def test_past_year_comes_from_civil_start_date(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach(api)
    late = await world.lesson(teacher, kind="private", title="Private lesson", capacity=1, priceCents=9000, methods=["venmo"], startDate=world.in_days(3))
    early = await world.lesson(teacher, kind="group", title="Old Clinic", capacity=4, priceCents=3000, methods=["venmo"], startDate=world.in_days(4))
    await _db.db.query("UPDATE offerings SET start_date = '2025-12-31', start_time = '23:30', status = 'archived' WHERE id = $1", [late["offering"]["id"]])
    await _db.db.query("UPDATE offerings SET start_date = '2026-01-01', start_time = '00:15', status = 'archived' WHERE id = $1", [early["offering"]["id"]])
    past = (await _all(api, coach))["past"]
    years = {i["title"]: i["startYear"] for i in past}
    assert years["Private lesson"] == 2025
    assert years["Old Clinic"] == 2026
    assert all(isinstance(i["startYear"], int) and i["lessonType"] is not None for i in past)


async def test_current_past_split_follows_business_time(api: httpx.AsyncClient) -> None:
    business_at("2026-12-01T00:25:00.000Z")
    teacher, coach = await people.coach("Alex Rivera")
    await people.pay_methods(api, coach)
    made = await world.lesson(teacher, kind="private", title="Private", capacity=1, priceCents=9000, methods=["venmo"], startDate="2026-12-07")
    session = await people.session_id(made["offering"]["id"])
    await _db.db.query("UPDATE offerings SET start_date = '2026-12-07' WHERE id = $1", [made["offering"]["id"]])
    await _db.db.query("UPDATE sessions SET starts_at = '2026-12-08T00:00:00Z', ends_at = '2026-12-08T01:00:00Z' WHERE id = $1", [session])
    body = await _all(api, coach)
    assert [i["id"] for i in body["current"]] == [made["offering"]["id"]]
    assert body["past"] == []


async def test_hitting_row_has_no_lesson_type_but_keeps_year(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach(api)
    await _db.db.query("UPDATE providers SET offers_hitting = true, hitting_minutes = 45 WHERE id = $1", [teacher["providerId"]])
    await world.lesson(teacher, kind="hitting", title="Paid hitting", capacity=1, priceCents=5000, methods=["venmo"], startDate=world.in_days(3))
    current = (await api.get("/v1/coach/offerings", headers=coach, params={"kind": "hitting"})).json()["current"]
    assert len(current) == 1
    assert current[0]["type"] == "offering" and current[0]["lessonType"] is None
    assert current[0]["startYear"] == int(world.in_days(3)[:4])
