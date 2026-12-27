import datetime as dt
from zoneinfo import ZoneInfo

import httpx

from app.core import db
from app.domains.find.service.cards import invited_entry
from tests import world
from tests.api.people import on_the_phone


async def test_weekly_single_day_uses_full_plural(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    made = await world.lesson(teacher, title="Monday Clinic", capacity=8, repeatWeekdays=[1])
    phone = await on_the_phone(await world.player("Sam Okafor"))
    found = await api.get("/v1/search", headers=phone, params={"q": "Monday Clinic"})
    assert found.status_code == 200, found.text[:200]
    [card] = [c for c in found.json()["sessions"] if c["title"] == "Monday Clinic"]
    assert card["scheduleText"] == "Mondays 6–7 PM", card["scheduleText"]
    assert made["offering"]["id"]


async def test_weekly_two_days_keep_short_join(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await world.lesson(teacher, title="Tuesday Clinic", capacity=8, repeatWeekdays=[2, 4])
    phone = await on_the_phone(await world.player("Sam Okafor"))
    found = await api.get("/v1/search", headers=phone, params={"q": "Tuesday Clinic"})
    [card] = [c for c in found.json()["sessions"] if c["title"] == "Tuesday Clinic"]
    assert card["scheduleText"] == "Tue and Thu 6–7 PM", card["scheduleText"]


async def test_find_level_text_keeps_ntrp_decimals(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    made = await world.lesson(teacher, title="Rated Clinic", capacity=8)
    await db.db.query("UPDATE offerings SET level_system = 'ntrp', level_min = 3, level_max = 4 WHERE id = $1", [made["offering"]["id"]])
    sam = await world.player("Sam Okafor")
    await db.db.query("UPDATE players SET ntrp = 3.5 WHERE user_id = $1 AND guardian_user_id IS NULL", [sam["userId"]])
    phone = await on_the_phone(sam)
    found = await api.get("/v1/search", headers=phone, params={"q": "Rated Clinic"})
    [card] = [c for c in found.json()["sessions"] if c["title"] == "Rated Clinic"]
    assert card["levelText"] == "NTRP 3.0–4.0", card["levelText"]


def test_invited_hold_text_uses_at_and_short_hour() -> None:
    hold = dt.datetime(2026, 12, 3, 18, 0, tzinfo=ZoneInfo("America/Chicago"))
    entry = invited_entry("p1", "Noah", "b1", hold, hold, "America/Chicago")
    assert entry["holdText"] == "Confirm by Thu, Dec 3 at 6 PM."
    half = invited_entry("p1", "Noah", "b1", hold.replace(hour=18, minute=30), hold, "America/Chicago")
    assert half["holdText"] == "Confirm by Thu, Dec 3 at 6:30 PM."
