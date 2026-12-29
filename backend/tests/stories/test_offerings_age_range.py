from uuid import uuid4

import httpx

from app.core import db as _db
from tests import world
from tests.stories import people


def _lesson(**changes) -> dict:
    return {
        "kind": "group",
        "title": "Saturday Clinic",
        "capacity": 8,
        "priceCents": 4000,
        "methods": ["cash"],
        "startDate": world.in_days(1),
        "startTime": "18:00",
        "durationMinutes": 90,
        "repeatWeekdays": [world.api_weekday(world.in_days(1))],
        "allowOverlap": True,
        "holidays": "keep",
        **changes,
    }


async def _create(api: httpx.AsyncClient, coach: dict, **changes) -> httpx.Response:
    return await api.post("/v1/coach/offerings", headers={**coach, "Idempotency-Key": uuid4().hex}, json=_lesson(**changes))


async def test_kids_range_derives_juniors_and_persists_bounds(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    made = await _create(api, coach, ageMin=6, ageMax=9)
    assert made.status_code == 201, made.text[:300]
    assert made.json()["offering"]["audience"] == "juniors"
    assert made.json()["offering"]["ageMin"] == 6 and made.json()["offering"]["ageMax"] == 9
    [row] = await _db.db.query("SELECT age_min, age_max FROM offerings WHERE id = $1", [made.json()["offering"]["id"]])
    assert (row["age_min"], row["age_max"]) == (6, 9)


async def test_age_edges_map_to_adults_and_all(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach()
    adults = await _create(api, coach, ageMin=18, ageMax=18)
    assert adults.json()["offering"]["audience"] == "adults"
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    everyone = await _create(api, coach, ageMin=5, ageMax=18)
    assert everyone.json()["offering"]["audience"] == "all"
    assert everyone.json()["offering"]["ageMin"] == 5 and everyone.json()["offering"]["ageMax"] == 18


async def test_safety_check_runs_against_derived_audience(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'pending' WHERE id = $1", [teacher["providerId"]])
    refused = await _create(api, coach, audience="adults", ageMin=6, ageMax=9)
    assert refused.status_code == 403, refused.text[:300]
    assert "safety check" in refused.json()["error"]["message"]
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    assert (await _create(api, coach, audience="adults", ageMin=6, ageMax=9)).status_code == 201


async def test_age_range_bounds_are_1_to_18_and_inverted_refused(api: httpx.AsyncClient) -> None:
    _, coach = await people.coach()
    assert "Minimum age" in (await _create(api, coach, ageMin=12, ageMax=8)).json()["error"]["message"]
    assert (await _create(api, coach, ageMin=1, ageMax=18)).status_code == 201
    assert (await _create(api, coach, ageMin=4, ageMax=8)).status_code == 201
    assert (await _create(api, coach, ageMin=0, ageMax=8)).status_code in (400, 422)
    assert (await _create(api, coach, ageMin=8, ageMax=19)).status_code in (400, 422)


async def test_update_re_derives_audience(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach()
    made = await _create(api, coach)
    assert made.json()["offering"]["audience"] == "adults"
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    juniors = await api.patch(f"/v1/coach/offerings/{made.json()['offering']['id']}", headers=coach, json={"ageMin": 10, "ageMax": 14})
    assert juniors.json()["offering"]["audience"] == "juniors"
    everyone = await api.patch(f"/v1/coach/offerings/{made.json()['offering']['id']}", headers=coach, json={"ageMin": 10, "ageMax": 18})
    assert everyone.json()["offering"]["audience"] == "all"


async def test_find_filters_on_derived_audience(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    assert (await _create(api, coach, ageMin=6, ageMax=9)).status_code == 201
    kids = await api.get("/v1/search", params={"what": "group", "audience": "kids"})
    assert kids.status_code == 200, kids.text[:300]
    assert any(s["title"] == "Saturday Clinic" for s in kids.json()["sessions"])
    adults = await api.get("/v1/search", params={"what": "group", "audience": "adults"})
    assert adults.status_code == 200, adults.text[:300]
    assert not any(s["title"] == "Saturday Clinic" for s in adults.json()["sessions"])
