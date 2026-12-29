import httpx
import pytest

from app.core import db as _db
from app.shared import time as ttime
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as help
from tests.stories.conftest import keyed

GUESTS = (("Maya Chen", 0), ("Sam Okafor", 1), ("Kim Lee", 2))


async def _dates(offering: str) -> list[dict]:
    return await _db.db.query(
        "SELECT s.id, s.starts_at AS at, count(b.id)::int AS booked, string_agg(b.status, ',') AS statuses FROM sessions s"
        " LEFT JOIN bookings b ON b.session_id = s.id WHERE s.offering_id = $1 AND s.status = 'scheduled' GROUP BY s.id ORDER BY s.starts_at, s.id",
        [offering],
    )


def _wall(at) -> tuple[str, str]:
    parts = ttime.zoned_parts(at, "America/Los_Angeles")
    return str(parts["date"]), str(parts["time"])


async def _series(api: httpx.AsyncClient, visibility: str, guests: tuple[tuple[str, int], ...] = GUESTS, **changes) -> dict:
    teacher, coach = await help.coach()
    wish = {"title": "Doubles Clinic", "audience": "all", "capacity": 4, "startDate": world.in_days(2), "repeatWeekdays": [2, 4], "visibility": visibility}
    offering = (await world.lesson(teacher, **{**wish, **changes}))["offering"]["id"]
    dates = await _dates(offering)
    [code] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    people: dict[str, dict] = {}
    for name, date in guests:
        if name not in people:
            people[name] = await world.player(name)
            player = await help.player_id(people[name]["userId"])
            joined = await api.post("/v1/me/coaches", headers=keyed(await on_the_phone(people[name])), json={"code": code["code"], "playerId": player})
            assert joined.status_code == 201, joined.text[:200]
        added = await api.post(
            f"/v1/coach/sessions/{dates[date]['id']}/players", headers=keyed(coach), json={"playerId": await help.player_id(people[name]["userId"])}
        )
        assert added.status_code == 201, added.text[:200]
    return {"coach": coach, "offering": offering, "people": people, "before": await _dates(offering)}


async def _told(person: dict) -> list[str]:
    rows = await _db.db.query("SELECT kind FROM notifications WHERE user_id = $1 AND dedupe_key LIKE 'series:%'", [person["userId"]])
    return [r["kind"] for r in rows]


@pytest.mark.parametrize("thursday_is_booked", [True, False])
@pytest.mark.parametrize("visibility", ["public", "invite"])
async def test_a_tuesday_onto_the_thursday_the_series_has_already(api: httpx.AsyncClient, visibility: str, thursday_is_booked: bool) -> None:
    guests = (("Maya Chen", 0), ("Sam Okafor", 1)) if thursday_is_booked else (("Maya Chen", 0),)
    w = await _series(api, visibility, guests, startDate=world.next_weekday(1))
    tuesday, thursday = w["before"][:2]
    wish = {"startDate": _wall(thursday["at"])[0], "startTime": "18:00", "fromSessionId": tuesday["id"]}
    moved = await api.post(f"/v1/coach/offerings/{w['offering']}/move", headers=keyed(w["coach"]), json=wish)
    assert moved.status_code == 200, moved.text[:300]
    assert moved.json()["offering"]["repeatWeekdays"] == [2, 4]
    after = await _dates(w["offering"])
    assert [_wall(d["at"])[0] for d in after] == [_wall(d["at"])[0] for d in w["before"][1:]]
    assert after[0]["id"] == (thursday if thursday_is_booked else tuesday)["id"]
    assert len(await _told(w["people"]["Maya Chen"])) == 1


async def _prices(offering: str) -> list[int]:
    rows = await _db.db.query("SELECT price_cents AS price FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [offering])
    return [r["price"] for r in rows]


async def test_a_new_price_from_the_chosen_date_on_leaves_the_series_whole(api: httpx.AsyncClient) -> None:
    w = await _series(api, "public", priceCents=4000, methods=["cash"])
    move = f"/v1/coach/offerings/{w['offering']}/move"
    first, *later = await _prices(w["offering"])
    assert (await api.post(move, headers=keyed(w["coach"]), json={"priceCents": 5500, "fromSessionId": w["before"][1]["id"]})).status_code == 200
    assert await _prices(w["offering"]) == [first, *(5500 for _ in later)]
    assert (await api.post(move, headers=keyed(w["coach"]), json={"priceCents": 6000})).status_code == 200
    assert set(await _prices(w["offering"])) == {6000}
