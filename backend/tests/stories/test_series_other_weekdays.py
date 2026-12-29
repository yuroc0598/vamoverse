import httpx
import pytest

from app.core import db
from app.shared import time as ttime
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as help
from tests.stories.conftest import keyed

SUN, MON, TUE, WED, THU, FRI, SAT = range(7)


async def _where(sessions: list[str]) -> dict[str, tuple[int, str, str]]:
    rows = await db.db.query("SELECT id, starts_at AS at, status FROM sessions WHERE id = ANY($1)", [sessions])
    parts = {row["id"]: ttime.zoned_parts(row["at"], "America/Los_Angeles") for row in rows}
    return {row["id"]: (ttime.weekday_of(str(parts[row["id"]]["date"])), str(parts[row["id"]]["time"]), row["status"]) for row in rows}


@pytest.mark.parametrize(
    "days,wish,after,told",
    [
        ([TUE, THU], {"repeatWeekdays": [THU]}, [(TUE, "18:00", "cancelled"), (THU, "18:00", "scheduled")], "Ann"),
        ([TUE, THU], {"repeatWeekdays": [THU, SAT]}, [(SAT, "18:00", "scheduled"), (THU, "18:00", "scheduled")], "Ann"),
        ([THU], {"repeatWeekdays": [TUE, THU]}, [(THU, "18:00", "scheduled")], ""),
        ([TUE, SUN], {"startTime": "19:00"}, [(TUE, "19:00", "scheduled"), (SUN, "19:00", "scheduled")], "Ann Bob"),
        (
            [MON, WED, FRI],
            {"repeatWeekdays": [WED, FRI]},
            [(MON, "18:00", "cancelled"), (WED, "18:00", "scheduled"), (FRI, "18:00", "scheduled")],
            "Ann",
        ),
    ],
    ids=["the first day goes", "another first day", "a day more before it", "a Sunday and a new time", "the first of three goes"],
)
async def test_people_keep_their_day_when_the_series_keeps_it(api: httpx.AsyncClient, days: list[int], wish: dict, after: list[tuple], told: str) -> None:
    teacher, coach = await help.coach()
    lesson = await world.lesson(teacher, title="Clinic", capacity=4, audience="all", startDate=world.next_weekday(MON), repeatWeekdays=days)
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT $2", [lesson["offering"]["id"], len(days)])
    sessions = [row["id"] for row in rows]
    people = {name: await world.player(name) for name in ("Ann", "Bob", "Cal")[: len(days)]}
    for person, session in zip(people.values(), sessions, strict=True):
        assert (await api.post("/v1/bookings", headers=keyed(await on_the_phone(person)), json={"sessionId": session})).status_code == 201
    moved = await api.post(f"/v1/coach/offerings/{lesson['offering']['id']}/move", headers=keyed(coach), json=wish)
    assert moved.status_code == 200, moved.text[:300]
    found = await _where(sessions)
    assert [found[session] for session in sessions] == after
    heard = await db.db.query("SELECT user_id FROM notifications WHERE kind IN ('session.moved', 'session.cancelled')")
    assert {row["user_id"] for row in heard} == {people[name]["userId"] for name in told.split()}
