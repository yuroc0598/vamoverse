import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _coach_headers(api: httpx.AsyncClient, name: str) -> tuple[dict, dict[str, str]]:
    teacher = await world.coach(name)
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    return teacher, await on_the_phone(teacher)


async def _lesson(teacher: dict, title: str, start: str, minutes: int, kind: str = "private", capacity: int = 1) -> str:
    lesson = await world.lesson(
        teacher,
        kind=kind,
        title=title,
        capacity=capacity,
        priceCents=9000,
        methods=["cash"],
        audience="all",
        startDate=world.in_days(2),
        startTime=start,
        durationMinutes=minutes,
        allowOverlap=True,
    )
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    return row["id"]


async def _page(api: httpx.AsyncClient, coach: dict[str, str], session_id: str) -> dict:
    seen = await api.get(f"/v1/coach/sessions/{session_id}", headers=coach)
    assert seen.status_code == 200, seen.text[:300]
    return seen.json()


async def _level(user_id: str) -> str:
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [user_id])
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [me["id"]])
    return me["id"]


async def test_taught_clash_names_the_other_title(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach_headers(api, "Alex Rivera")
    solo = await _lesson(teacher, "Solo Hour", "11:00", 60)
    await _lesson(teacher, "Match Play", "11:00", 90, kind="group", capacity=8)
    page = await _page(api, coach, solo)
    assert page["clash"] == "Clashes with your Match Play, 11 AM–12:30 PM"


async def test_played_clash_names_lesson_and_coach(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach_headers(api, "Alex Rivera")
    maria, _ = await _coach_headers(api, "Maria Garcia")
    mine = await _lesson(maria, "Solo Hour", "11:00", 60)
    me = await _level(teacher["userId"])
    made = await world.booked(teacher, mine, playerIds=[me], method="cash")
    assert made["booking"]["status"] == "confirmed"
    group = await _lesson(teacher, "Saturday Clinic", "11:30", 60, kind="group", capacity=8)
    page = await _page(api, coach, group)
    assert page["clash"] == "Clashes with your private lesson with Maria, 11 AM–12 PM"


async def test_camp_day_clash_both_ways(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach_headers(api, "Alex Rivera")
    solo = await _lesson(teacher, "Solo Hour", "14:00", 60)
    camp = await world.camp(
        teacher,
        title="Winter Camp",
        audience="all",
        methods=["cash"],
        schedule={"startDate": world.in_days(2), "endDate": world.in_days(2), "startTime": "11:00", "endTime": "12:30"},
        options=[{"label": "Whole camp", "priceCents": 15000}],
    )
    [day] = await db.db.query("SELECT id, starts_at FROM event_days WHERE event_id = $1", [camp["event"]["id"]])
    await db.db.query("UPDATE sessions SET starts_at = $2, ends_at = $2 + interval '1 hour' WHERE id = $1", [solo, day["starts_at"]])
    lesson_page = await _page(api, coach, solo)
    assert lesson_page["clash"] == "Clashes with your Winter Camp, 11 AM–12:30 PM"
    day_page = await _page(api, coach, day["id"])
    assert day_page["clash"] == "Clashes with your Solo Hour, 11 AM–12 PM"


async def test_several_clashes_join_at_most_three(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach_headers(api, "Alex Rivera")
    solo = await _lesson(teacher, "Solo Hour", "11:00", 60)
    for i, start in enumerate(["11:00", "11:05", "11:10", "11:15"]):
        await _lesson(teacher, f"Clash {i}", start, 60, kind="group", capacity=8)
    page = await _page(api, coach, solo)
    assert page["clash"] is not None and page["clash"].count(" · ") == 2, page["clash"]
    assert "Clash 3" not in page["clash"] and page["clash"].index("Clash 0") < page["clash"].index("Clash 2")


async def test_no_clash_is_null(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach_headers(api, "Alex Rivera")
    solo = await _lesson(teacher, "Solo Hour", "11:00", 60)
    await _lesson(teacher, "Far Away", "14:00", 60, kind="group", capacity=8)
    page = await _page(api, coach, solo)
    assert page["clash"] is None


async def test_cancelled_session_has_no_clash(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach_headers(api, "Alex Rivera")
    solo = await _lesson(teacher, "Solo Hour", "11:00", 60)
    await _lesson(teacher, "Match Play", "11:00", 90, kind="group", capacity=8)
    done = await api.post(f"/v1/coach/sessions/{solo}/cancel", headers=keyed(coach), json={"reasonKey": "weather"})
    assert done.is_success, done.text[:300]
    page = await _page(api, coach, solo)
    assert page["clash"] is None


async def test_touching_times_do_not_clash(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach_headers(api, "Alex Rivera")
    solo = await _lesson(teacher, "Solo Hour", "11:00", 60)
    await _lesson(teacher, "Noon Hour", "12:00", 60)
    page = await _page(api, coach, solo)
    assert page["clash"] is None


async def test_invited_booking_does_not_clash(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach_headers(api, "Alex Rivera")
    maria, maria_phone = await _coach_headers(api, "Maria Garcia")
    feeder = await _lesson(maria, "Feeder Clinic", "14:00", 60, kind="group", capacity=8)
    me = await _level(teacher["userId"])
    made = await world.booked(teacher, feeder, playerIds=[me], method="cash")
    assert made["booking"]["status"] == "confirmed"
    mine = await _lesson(maria, "Solo Hour", "11:00", 60)
    sent = await api.post(f"/v1/coach/sessions/{mine}/invites", headers=keyed(maria_phone), json={"playerId": me})
    assert sent.status_code == 201, sent.text[:300]
    group = await _lesson(teacher, "Saturday Clinic", "11:30", 60, kind="group", capacity=8)
    page = await _page(api, coach, group)
    assert page["clash"] is None
