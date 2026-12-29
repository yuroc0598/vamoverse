from datetime import date, datetime
from uuid import uuid4

import httpx

from app.core import db
from app.domains.bookings.schemas import NewBooking
from app.domains.bookings.service import booking as booking_svc
from app.domains.calendar.service.pending import place_at
from tests import world
from tests.api.people import on_the_phone

FIRST, SECOND = (date(world.current_year(), 12, day) for day in (1, 2))
FOUR_PM_PT = f"{SECOND}T00:00:00+00:00"
HALF_PAST_FIVE_PT = f"{SECOND}T01:30:00+00:00"


async def _booked_lesson(provider_tz: str | None = None) -> dict:
    teacher = await world.coach()
    if provider_tz:
        await db.db.query("UPDATE providers SET timezone = $1 WHERE id = $2", [provider_tz, teacher["providerId"]])
    parent = await world.player("Noah Fam")
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=4000, methods=["cash"], audience="adults")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    await booking_svc.book(db.db, parent, NewBooking.model_validate({"sessionId": session["id"], "playerIds": [me["id"]], "method": "cash"}), uuid4().hex)
    await db.db.query("UPDATE sessions SET starts_at = $1, ends_at = $2 WHERE id = $3", [FOUR_PM_PT, HALF_PAST_FIVE_PT, session["id"]])
    return {"teacher": teacher, "parent": parent, "sessionId": session["id"]}


async def _items(api: httpx.AsyncClient, headers: dict[str, str], day: str, tz: str) -> list[dict]:
    page = await api.get(f"/v1/calendar?from={day}&to={day}&timezone={tz.replace('/', '%2F')}", headers=headers)
    assert page.status_code == 200, page.text[:300]
    return page.json()["items"]


async def test_same_zone_has_no_note(api: httpx.AsyncClient) -> None:
    home = await _booked_lesson()
    mine = await on_the_phone(home["parent"])
    [item] = await _items(api, mine, str(FIRST), "America/Los_Angeles")
    assert item["zoneNote"] is None
    assert (item["date"], item["timeText"]) == (str(FIRST), "4:00 – 5:30 PM")


async def test_new_york_sees_home_time_in_note(api: httpx.AsyncClient) -> None:
    home = await _booked_lesson()
    mine = await on_the_phone(home["parent"])
    [item] = await _items(api, mine, str(FIRST), "America/New_York")
    assert (item["date"], item["timeText"]) == (str(FIRST), "7:00 – 8:30 PM")
    assert item["zoneNote"] == "4–5:30 PM Pacific Time"


async def test_tokyo_note_carries_home_day(api: httpx.AsyncClient) -> None:
    home = await _booked_lesson()
    mine = await on_the_phone(home["parent"])
    [item] = await _items(api, mine, str(SECOND), "Asia/Tokyo")
    assert (item["date"], item["timeText"]) == (str(SECOND), "9:00 – 10:30 AM")
    assert item["zoneNote"] == f"{FIRST:%a}, Dec 1 · 4–5:30 PM Pacific Time"


async def test_tokyo_lesson_seen_from_home_carries_tokyo_day(api: httpx.AsyncClient) -> None:
    home = await _booked_lesson("Asia/Tokyo")
    mine = await on_the_phone(home["parent"])
    [item] = await _items(api, mine, str(FIRST), "America/Los_Angeles")
    assert (item["date"], item["timeText"]) == (str(FIRST), "4:00 – 5:30 PM")
    assert item["zoneNote"] == f"{SECOND:%a}, Dec 2 · 9–10:30 AM Japan Standard Time"


async def test_coach_calendar_names_home_time(api: httpx.AsyncClient) -> None:
    home = await _booked_lesson()
    coach = await on_the_phone(home["teacher"])
    [item] = await _items(api, coach, str(FIRST), "America/New_York")
    assert item["zoneNote"] == "4–5:30 PM Pacific Time"


async def _placed_event_day(event_id: str) -> None:
    await db.db.query(
        "DELETE FROM event_days WHERE event_id = $1 AND id NOT IN (SELECT id FROM event_days WHERE event_id = $1 ORDER BY date LIMIT 1)", [event_id]
    )
    await db.db.query(
        f"UPDATE event_days SET date = '{FIRST}', starts_at = '{FIRST}T17:00:00+00:00', ends_at = '{FIRST}T20:00:00+00:00' WHERE event_id = $1",
        [event_id],
    )


async def test_camp_day_names_home_time(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    parent = await world.player("Camp Fam")
    made = await world.camp(teacher)
    await world.registered(parent, made)
    await _placed_event_day(made["event"]["id"])
    mine = await on_the_phone(parent)
    [item] = await _items(api, mine, str(FIRST), "America/New_York")
    assert item["kind"] == "camp"
    assert item["zoneNote"] == "9 AM–12 PM Pacific Time"


async def test_tournament_names_home_time(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    parent = await world.player("Match Fam")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    made = await world.camp(
        teacher,
        kind="match",
        title="Winter Open",
        audience="all",
        options=[{"label": "Open", "priceCents": 0, "capacity": 16, "division": {"format": "singles", "gender": "open"}}],
    )
    await world.registered(parent, made)
    await _placed_event_day(made["event"]["id"])
    mine = await on_the_phone(parent)
    [item] = await _items(api, mine, str(FIRST), "America/New_York")
    assert item["kind"] == "tournament"
    assert item["zoneNote"] == "9 AM–12 PM Pacific Time"


def test_dst_spring_note_keeps_home_wall_time() -> None:
    note = place_at(
        "America/New_York", "America/Los_Angeles", datetime.fromisoformat("2027-03-14T23:00:00+00:00"), datetime.fromisoformat("2027-03-15T00:30:00+00:00")
    )
    assert note["zoneNote"] == "4–5:30 PM Pacific Time"


def test_dst_fall_note_keeps_home_wall_time() -> None:
    note = place_at(
        "America/New_York", "America/Los_Angeles", datetime.fromisoformat("2027-11-08T00:00:00+00:00"), datetime.fromisoformat("2027-11-08T01:30:00+00:00")
    )
    assert note["zoneNote"] == "4–5:30 PM Pacific Time"


def test_same_offset_zone_still_noted() -> None:
    note = place_at(
        "America/Los_Angeles", "America/Phoenix", datetime.fromisoformat("2026-07-01T23:00:00+00:00"), datetime.fromisoformat("2026-07-02T00:30:00+00:00")
    )
    assert note["zoneNote"] == "4–5:30 PM Mountain Standard Time"


def test_moved_time_note_names_new_home_time() -> None:
    note = place_at(
        "America/New_York", "America/Los_Angeles", datetime.fromisoformat("2026-12-03T01:00:00+00:00"), datetime.fromisoformat("2026-12-03T02:00:00+00:00")
    )
    assert note["zoneNote"] == "5–6 PM Pacific Time"
