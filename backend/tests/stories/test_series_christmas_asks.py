import httpx

from app.core import db as _db
from tests.stories import people
from tests.stories.conftest import business_at

CHRISTMAS = "2026-12-25"


def _series_input(**changes) -> dict:
    return {
        "kind": "group",
        "title": "Clinic",
        "capacity": 6,
        "priceCents": 3000,
        "methods": ["cash"],
        "startDate": "2026-12-18",
        "startTime": "17:00",
        "durationMinutes": 60,
        "repeatWeekdays": [5],
        "endDate": CHRISTMAS,
        **changes,
    }


async def test_christmas_in_a_new_series_asks_skip_or_keep(api: httpx.AsyncClient) -> None:
    business_at("2026-12-01T00:25:00.000Z")
    _, coach = await people.coach()
    refused = await api.post("/v1/coach/offerings", headers=coach, json=_series_input())
    assert refused.status_code == 409, refused.text[:300]
    assert refused.json()["error"]["details"]["reason"] == "holidays"
    assert refused.json()["error"]["details"]["choices"] == {"skip": "Skip it", "keep": "Keep it"}
    assert refused.json()["error"]["message"].startswith("This includes Fri, Dec 25 (Christmas). Skip it?")
    skipped = await api.post("/v1/coach/offerings", headers=coach, json=_series_input(title="Clinic skip", holidays="skip"))
    assert skipped.status_code in (200, 201), skipped.text[:300]
    view = await api.get(f"/v1/coach/offerings/{skipped.json()['offering']['id']}", headers=coach)
    gap = next(g for g in view.json()["gaps"] if g["date"] == CHRISTMAS)
    assert gap["text"].endswith("skipped · holiday")
    kept = await api.post("/v1/coach/offerings", headers=coach, json=_series_input(title="Clinic keep", startTime="09:00", holidays="keep"))
    assert kept.status_code in (200, 201), kept.text[:300]
    rows = await _db.db.query(
        "SELECT 1 FROM sessions WHERE offering_id = $1 AND (starts_at AT TIME ZONE 'America/Los_Angeles')::date = $2::date",
        [kept.json()["offering"]["id"], CHRISTMAS],
    )
    assert len(rows) == 1


async def test_series_running_over_christmas_asks_before_publishing(api: httpx.AsyncClient) -> None:
    business_at("2026-12-01T00:25:00.000Z")
    _, coach = await people.coach()
    refused = await api.post("/v1/coach/offerings", headers=coach, json=_series_input(title="Long clinic", startDate="2026-12-02", endDate="2026-12-31"))
    assert refused.status_code == 409, refused.text[:300]
    assert refused.json()["error"]["details"]["reason"] == "holidays"
    assert "Dec 25 (Christmas)" in refused.json()["error"]["message"]
