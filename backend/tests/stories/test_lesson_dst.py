from datetime import datetime
from zoneinfo import ZoneInfo

import httpx

from app.core import db
from app.domains.schedule.service.recurrence import expand
from tests import world
from tests.stories.conftest import keyed
from tests.stories.people import coach


def la_time(value: datetime) -> str:
    return value.astimezone(ZoneInfo("America/Los_Angeles")).strftime("%b %-d, %-I:%M %p")


async def test_weekly_sessions_keep_wall_clock_across_dst() -> None:
    spec = {
        "timezone": "America/Los_Angeles",
        "startDate": "2026-10-23",
        "startTime": "15:30",
        "durationMinutes": 75,
        "slotsPerDay": 1,
        "repeatWeekdays": [5],
        "repeatEveryWeeks": 1,
        "endDate": "2026-11-13",
    }
    assert [la_time(o["startsAt"]) for o in expand(spec, "2026-10-23", "2026-11-13")] == [
        "Oct 23, 3:30 PM",
        "Oct 30, 3:30 PM",
        "Nov 6, 3:30 PM",
        "Nov 13, 3:30 PM",
    ]


async def test_moved_date_only_differs_on_public_page(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Alex Rivera")
    await db.db.query("UPDATE providers SET timezone = 'America/Los_Angeles' WHERE id = $1", [teacher["providerId"]])
    friday = world.next_weekday(5)
    group = await world.lesson(
        teacher,
        title="Junior Development",
        startDate=friday,
        startTime="15:30",
        durationMinutes=75,
        repeatWeekdays=[5],
        endDate=world.in_days(40),
        capacity=6,
    )
    offering_id = group["offering"]["id"]
    await db.db.query("UPDATE offerings SET start_date = '2026-10-23' WHERE id = $1", [offering_id])
    lessons = await api.get("/v1/coach/offerings", headers=teacher_headers, params={"kind": "lessons"})
    [card] = [o for o in lessons.json()["current"] if o["id"] == offering_id]
    assert "3:30 – 4:45 PM" in card["summary"]
    [slug] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])

    async def times() -> list[str]:
        public = await api.get(f"/v1/coaches/{slug['slug']}/schedule", headers=teacher_headers)
        assert public.status_code == 200, public.text[:300]
        return [la_time(datetime.fromisoformat(x["startsAt"])) for x in public.json()["sessions"] if x["offeringId"] == offering_id]

    seen = await times()
    assert seen and {t.split(", ")[1] for t in seen} == {"3:30 PM"}
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering_id])
    moved = await api.post(f"/v1/coach/sessions/{row['id']}/move", headers=keyed(teacher_headers), json={"startTime": "16:30"})
    assert moved.status_code in (200, 201), moved.text[:300]
    assert (await times())[0].endswith("4:30 PM")
    lessons = await api.get("/v1/coach/offerings", headers=teacher_headers, params={"kind": "lessons"})
    [card] = [o for o in lessons.json()["current"] if o["id"] == offering_id]
    assert "3:30 – 4:45 PM" in card["summary"]
