import uuid
from datetime import UTC, date, datetime, timedelta

import httpx

from app.core import clock, db
from tests import world
from tests.api.people import on_the_phone

_WEEK = [{"weekday": day, "startTime": "08:00", "endTime": "20:00"} for day in range(7)]


async def _coach(api: httpx.AsyncClient, timezone: str | None = None) -> tuple[dict, dict[str, str], str, str]:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    phone = await on_the_phone(teacher)
    court = (await api.post("/v1/coach/courts", headers={**phone, "Idempotency-Key": uuid.uuid4().hex}, json={"name": "Center"})).json()
    settings: dict[str, object] = {"privateMinutes": 60, "ratePrivateCents": 9000, "rateJuniorPrivateCents": 7000}
    if timezone is not None:
        settings["timezone"] = timezone
    assert (await api.patch("/v1/coach/settings", headers=phone, json=settings)).status_code == 200
    week = [{**h, "courtId": court["id"]} for h in _WEEK]
    assert (await api.put("/v1/coach/hours", headers=phone, json={"hours": week, "gapMinutes": 0})).status_code == 200
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    [row] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    return teacher, phone, row["slug"], teacher["providerId"]


async def _family(api: httpx.AsyncClient) -> tuple[dict[str, str], str, str]:
    parent = await world.player("Pat Parent")
    junior = await world.junior(parent, "Noah Kid", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    return await on_the_phone(parent), me["id"], junior["id"]


async def _clinic(teacher: dict, capacity: int = 8) -> tuple[str, list[str]]:
    day2 = date.today() + timedelta(days=2)
    weekday = day2.weekday()
    lesson = await world.lesson(
        teacher,
        kind="group",
        title="Junior Development",
        capacity=capacity,
        priceCents=4000,
        methods=["cash"],
        startTime="18:00",
        audience="all",
        startDate=day2.isoformat(),
        repeatWeekdays=[weekday, (weekday + 1) % 7],
        endDate=(date.today() + timedelta(days=16)).isoformat(),
    )
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    return lesson["offering"]["id"], [r["id"] for r in rows]


async def test_page_group_shows_family_booking_state(api: httpx.AsyncClient) -> None:
    teacher, _, slug, _ = await _coach(api)
    phone, _, kid_id = await _family(api)
    _, sessions = await _clinic(teacher)
    made = await api.post(
        "/v1/bookings", headers={**phone, "Idempotency-Key": uuid.uuid4().hex}, json={"sessionId": sessions[0], "playerIds": [kid_id], "method": "cash"}
    )
    assert made.status_code == 201, made.text[:200]
    [group] = [g for g in (await api.get(f"/v1/coaches/{slug}", headers=phone)).json()["groups"] if g["title"] == "Junior Development"]
    assert group["booked"] is True
    assert group["enrolled"] == [{"playerId": kid_id, "name": "Noah Kid"}]
    assert group["waitlistPosition"] is None
    [group] = [g for g in (await api.get(f"/v1/coaches/{slug}")).json()["groups"] if g["title"] == "Junior Development"]
    assert (group["booked"], group["enrolled"], group["waitlistPosition"]) == (False, [], None)


async def test_page_group_shows_waitlist_position(api: httpx.AsyncClient) -> None:
    teacher, _, slug, _ = await _coach(api)
    phone, me_id, kid_id = await _family(api)
    _, sessions = await _clinic(teacher, capacity=1)
    made = await api.post(
        "/v1/bookings", headers={**phone, "Idempotency-Key": uuid.uuid4().hex}, json={"sessionId": sessions[0], "playerIds": [kid_id], "method": "cash"}
    )
    assert made.status_code == 201, made.text[:200]
    wait = await api.post(
        "/v1/bookings",
        headers={**phone, "Idempotency-Key": uuid.uuid4().hex},
        json={"sessionId": sessions[0], "waitlistPlayerIds": [me_id], "method": "cash"},
    )
    assert wait.status_code == 201, wait.text[:300]
    [group] = [g for g in (await api.get(f"/v1/coaches/{slug}", headers=phone)).json()["groups"] if g["title"] == "Junior Development"]
    assert group["waitlistPosition"] == 1


def _next_new_year_in_auckland() -> datetime:
    now = clock.now()
    midnight = datetime(now.year, 12, 31, 11, 0, tzinfo=UTC)
    return midnight if midnight > now else midnight.replace(year=now.year + 1)


async def test_birthday_uses_coach_timezone_in_both(api: httpx.AsyncClient) -> None:
    _, _, slug, provider_id = await _coach(api, "Pacific/Auckland")
    clock.pin(_next_new_year_in_auckland())
    parent = await world.player("Pat Parent")
    junior = await world.junior(parent, "Noa Kid", clock.now().year - 17)
    phone = await on_the_phone(parent)
    try:
        found = (await api.get("/v1/lesson-requests/availability", headers=phone, params={"coachProviderId": provider_id})).json()
        by_id = {p["playerId"]: p["priceCents"] for p in found["players"]}
        assert by_id[junior["id"]] == 9000
        times = (await api.get(f"/v1/coaches/{slug}/open-times", headers=phone, params={"role": "private", "days": 3, "forPlayerId": junior["id"]})).json()
        assert times["priceCents"] == 9000
    finally:
        clock.pin(None)
