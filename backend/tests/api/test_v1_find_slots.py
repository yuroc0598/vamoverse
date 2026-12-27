from datetime import UTC, date, datetime, timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo

import httpx
import pytest

from app.core import clock, db
from tests import world
from tests.api.people import on_the_phone

_LA = ZoneInfo("America/Los_Angeles")

_WEEK = [{"weekday": day, "startTime": "08:00", "endTime": "20:00"} for day in range(7)]
_MON = [{"weekday": 1, "startTime": "09:00", "endTime": "12:00"}]


async def _coach(api: httpx.AsyncClient, name: str, hours: list[dict] | None = None) -> tuple[dict, dict[str, str], str]:
    teacher = await world.coach(name)
    assert teacher["providerId"] is not None
    phone = await on_the_phone(teacher)
    court = (await api.post("/v1/coach/courts", headers={**phone, "Idempotency-Key": uuid4().hex}, json={"name": "Center"})).json()
    await api.patch("/v1/coach/settings", headers=phone, json={"privateMinutes": 60, "ratePrivateCents": 8000})
    week = [{**h, "courtId": court["id"]} for h in (hours if hours is not None else _WEEK)]
    kept = await api.put("/v1/coach/hours", headers=phone, json={"hours": week, "gapMinutes": 0})
    assert kept.status_code == 200, kept.text[:200]
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    [row] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    return teacher, phone, row["slug"]


async def _sessions(api: httpx.AsyncClient, phone: dict[str, str], params: dict) -> list[dict]:
    return (await api.get("/v1/search", headers=phone, params=params)).json()["sessions"]


def _next_at(hour: int, minute: int) -> datetime:
    now = datetime.now(_LA)
    at = now.replace(hour=hour, minute=minute, second=0, microsecond=0)
    if at <= now:
        at += timedelta(days=1)
    return at.astimezone(UTC)


async def _first_slot_pair(api: httpx.AsyncClient, seeker: dict[str, str], slug: str) -> tuple[dict, dict]:
    times = (await api.get(f"/v1/coaches/{slug}/open-times", headers=seeker, params={"role": "private", "days": 14})).json()
    first = next(slot for day in times["days"] for slot in day["slots"])
    [card] = [c for c in await _sessions(api, seeker, {"q": "Alex Rivera"}) if c["kind"] == "openTime"]
    return first, card


@pytest.mark.parametrize(("hour", "minute"), [(17, 0), (23, 30)])
async def test_open_time_card_matches_endpoint_in_the_evening(api: httpx.AsyncClient, hour: int, minute: int) -> None:
    teacher, _, slug = await _coach(api, "Alex Rivera")
    await db.db.query("UPDATE providers SET timezone = 'America/Los_Angeles' WHERE id = $1", [teacher["providerId"]])
    seeker = await on_the_phone(await world.player("Sam Seeker"))
    clock.pin(_next_at(hour, minute))
    try:
        first, card = await _first_slot_pair(api, seeker, slug)
    finally:
        clock.pin(None)
    assert card["startsAt"] == first["startsAt"] and card["endsAt"] == first["endsAt"]


async def test_open_time_card_matches_endpoint_for_new_york_coach(api: httpx.AsyncClient) -> None:
    late = [{"weekday": day, "startTime": "08:00", "endTime": "23:00"} for day in range(7)]
    teacher, _, slug = await _coach(api, "Alex Rivera", late)
    await db.db.query("UPDATE providers SET timezone = 'America/New_York' WHERE id = $1", [teacher["providerId"]])
    seeker = await on_the_phone(await world.player("Sam Seeker"))
    clock.pin(_next_at(17, 0))
    try:
        first, card = await _first_slot_pair(api, seeker, slug)
    finally:
        clock.pin(None)
    assert card["startsAt"] == first["startsAt"] and card["endsAt"] == first["endsAt"]


async def test_open_time_row_matches_open_times_endpoint(api: httpx.AsyncClient) -> None:
    teacher, _, slug = await _coach(api, "Alex Rivera")
    seeker = await on_the_phone(await world.player("Sam Seeker"))
    times = (await api.get(f"/v1/coaches/{slug}/open-times", headers=seeker, params={"role": "private", "days": 14})).json()
    first = next(slot for day in times["days"] for slot in day["slots"])
    [card] = [c for c in await _sessions(api, seeker, {"q": "Alex Rivera"}) if c["kind"] == "openTime"]
    assert card["lessonKind"] == "private"
    assert card["sessionId"] is None and card["slotToken"]
    assert card["target"] == {"kind": "openTime", "id": card["slotToken"]}
    quoted = await api.post("/v1/open-times/quote", headers=seeker, json={"slotToken": card["slotToken"]})
    assert quoted.status_code == 200, quoted.text[:200]
    assert card["title"] == "Alex Rivera" and card["providerName"] == "Alex Rivera"
    assert card["providerSlug"] == slug and card["placeText"] == "Center"
    assert card["startsAt"] == first["startsAt"] and card["endsAt"] == first["endsAt"]
    assert card["priceText"] == "$80" and card["amountCents"] == 8000
    assert card["spotsText"] == "Available" and card["availability"] == "open"
    assert card["link"].startswith(f"/p/{slug}/book?date=") and card["link"].endswith(f"&startsAt={card['startsAt']}")
    assert card["booked"] is False and card["enrolled"] == []
    assert teacher["providerId"] is not None


async def test_earlier_single_session_wins_over_slot(api: httpx.AsyncClient) -> None:
    after = date.fromisoformat(world.in_days(3))
    hours = [{"weekday": after.isoweekday() % 7, "startTime": "09:00", "endTime": "12:00"}]
    teacher, _, _ = await _coach(api, "Alex Rivera", hours)
    await world.lesson(teacher, kind="private", title="Solo Hour", capacity=1, priceCents=0, startDate=world.in_days(1))
    seeker = await on_the_phone(await world.player("Sam Seeker"))
    cards = await _sessions(api, seeker, {"q": "Alex Rivera"})
    kinds = [c["kind"] for c in cards if c["providerName"] == "Alex Rivera" and c["lessonKind"] == "private"]
    assert kinds == ["session"]


async def test_earlier_slot_wins_over_later_session(api: httpx.AsyncClient) -> None:
    teacher, _, _ = await _coach(api, "Alex Rivera", _MON)
    await world.lesson(teacher, kind="private", title="Solo Hour", capacity=1, priceCents=0, startDate=world.in_days(9))
    seeker = await on_the_phone(await world.player("Sam Seeker"))
    cards = await _sessions(api, seeker, {"q": "Alex Rivera"})
    kinds = [c["kind"] for c in cards if c["providerName"] == "Alex Rivera" and c["lessonKind"] == "private"]
    assert kinds == ["openTime"]


async def test_slot_rows_follow_day_time_and_price_filters(api: httpx.AsyncClient) -> None:
    await _coach(api, "Alex Rivera", _MON)
    seeker = await on_the_phone(await world.player("Sam Seeker"))

    async def open_rows(**params: object) -> list[dict]:
        return [c for c in await _sessions(api, seeker, {"q": "Alex Rivera", **params}) if c["kind"] == "openTime"]

    assert len(await open_rows()) == 1
    assert await open_rows(days=[6]) == []
    assert await open_rows(times=["evening"]) == []
    assert await open_rows(maxPriceCents=100) == []
    assert len(await open_rows(maxPriceCents=8000)) == 1


async def test_junior_skips_unverified_coach(api: httpx.AsyncClient) -> None:
    teacher, _, _ = await _coach(api, "Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'pending' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Kim")
    junior = await world.junior(parent, "Noah Kim", 2015)
    parent_phone, seeker = await on_the_phone(parent), await on_the_phone(await world.player("Sam Seeker"))
    assert [c for c in await _sessions(api, parent_phone, {"q": "Alex Rivera", "forPlayerId": junior["id"]}) if c["kind"] == "openTime"] == []
    assert len([c for c in await _sessions(api, seeker, {"q": "Alex Rivera"}) if c["kind"] == "openTime"]) == 1
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    assert len([c for c in await _sessions(api, parent_phone, {"q": "Alex Rivera", "forPlayerId": junior["id"]}) if c["kind"] == "openTime"]) == 1


async def test_hitting_row_and_what_filter(api: httpx.AsyncClient) -> None:
    teacher, _, _ = await _coach(api, "Alex Rivera")
    await db.db.query("UPDATE providers SET offers_hitting = true, hitting_minutes = 60, rate_hitting_cents = 5000 WHERE id = $1", [teacher["providerId"]])
    seeker = await on_the_phone(await world.player("Sam Seeker"))
    rows = [c for c in await _sessions(api, seeker, {"q": "Alex Rivera"}) if c["kind"] == "openTime"]
    assert sorted(c["lessonKind"] for c in rows) == ["hitting", "private"]
    assert [c["lessonKind"] for c in await _sessions(api, seeker, {"q": "Alex Rivera", "what": ["private"]}) if c["kind"] == "openTime"] == ["private"]


async def test_no_slot_row_for_own_or_blocked_coach(api: httpx.AsyncClient) -> None:
    teacher, coach_phone, _ = await _coach(api, "Alex Rivera")
    stranger = await world.player("Sam Seeker")
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [stranger["userId"], teacher["userId"]])
    stranger_phone = await on_the_phone(stranger)
    assert [c for c in await _sessions(api, coach_phone, {"q": "Tennis"}) if c["kind"] == "openTime"] == []
    assert [c for c in await _sessions(api, stranger_phone, {"q": "Alex Rivera"}) if c["kind"] == "openTime"] == []


async def test_place_hidden_without_home_courts_permission(api: httpx.AsyncClient) -> None:
    _, coach_phone, _ = await _coach(api, "Alex Rivera")
    stranger = await on_the_phone(await world.player("Sam Seeker"))

    async def place() -> object:
        [card] = [c for c in await _sessions(api, stranger, {"q": "Alex Rivera"}) if c["kind"] == "openTime"]
        return card["placeText"]

    assert await place() == "Center"
    switched = await api.patch("/v1/me/profile-visibility", headers=coach_phone, json={"homeCourts": False, "city": False})
    assert switched.status_code == 200, switched.text[:200]
    assert await place() is None
