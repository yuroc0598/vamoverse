import datetime

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


def _add_days(day: str, n: int) -> str:
    return (datetime.date(int(day[:4]), int(day[5:7]), int(day[8:10])) + datetime.timedelta(days=n)).isoformat()


def _next_sunday() -> str:
    day = world.in_days(7)
    while world.api_weekday(day) != 0:
        day = _add_days(day, 1)
    return day


def _month_day(day: str) -> str:
    months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    return f"{months[int(day[5:7]) - 1]} {int(day[8:10])}"


async def _sunday_series(api: httpx.AsyncClient) -> dict:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET timezone = 'America/Los_Angeles', safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    phone = await on_the_phone(coach)
    start = _next_sunday()
    lesson = await world.lesson(
        coach,
        kind="group",
        title="Sunday Clinic",
        capacity=4,
        audience="all",
        methods=["cash"],
        priceCents=5000,
        startDate=start,
        endDate=_add_days(start, 28),
        startTime="17:00",
        durationMinutes=60,
        repeatWeekdays=[0],
    )
    sessions = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at", [lesson["offering"]["id"]])
    assert len(sessions) == 5
    return {"coach": coach, "phone": phone, "sessions": sessions, "offering": lesson["offering"], "start": start, "end": _add_days(start, 28)}


async def _join(api: httpx.AsyncClient, coach_id: str, person) -> dict:
    code = (await db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [coach_id]))[0]["code"]
    joined = await api.post("/v1/me/coaches", headers=await on_the_phone(person), json={"code": code})
    assert joined.status_code in (200, 201), joined.text[:200]
    return await on_the_phone(person)


async def _listed(api: httpx.AsyncClient, headers: dict, start: str, end: str) -> list:
    found = await api.get("/v1/calendar", headers=headers, params={"from": start, "to": end})
    assert found.status_code == 200, found.text[:200]
    return found.json()["items"]


async def test_invite_series_groups_with_shape(api: httpx.AsyncClient) -> None:
    made = await _sunday_series(api)
    maya = await world.player("Maya Series")
    mine = await _join(api, made["coach"]["providerId"], maya)
    for session in made["sessions"]:
        invited = await api.post(
            f"/v1/coach/sessions/{session['id']}/invites",
            headers=made["phone"],
            json={"playerId": (await db.db.query("SELECT id FROM players WHERE user_id = $1", [maya["userId"]]))[0]["id"]},
        )
        assert invited.status_code == 201, invited.text[:200]
    rows = [i for i in await _listed(api, mine, made["start"], made["end"]) if i["link"]["bookingId"]]
    assert len(rows) == 5
    for row in rows:
        assert row["isInvite"] is True
        assert row["series"]["count"] == 5
        assert (row["series"]["startDate"], row["series"]["endDate"]) == (made["start"], made["end"])
        if made["start"][5:7] == made["end"][5:7]:
            want_label = f"Sundays 5–6 PM · 5 lessons · {_month_day(made['start'])}–{int(made['end'][8:10])}"
        else:
            want_label = f"Sundays 5–6 PM · 5 lessons · {_month_day(made['start'])} – {_month_day(made['end'])}"
        assert row["series"]["label"] == want_label
        assert (row["series"]["totalPriceCents"], row["series"]["priceText"], row["series"]["offeringId"]) == (25000, "$250", made["offering"]["id"])
    assert len({r["series"]["firstBookingId"] for r in rows}) == 1
    assert rows[0]["link"]["bookingId"] == rows[0]["series"]["firstBookingId"]


async def test_single_invite_and_booking_leave_series_null(api: httpx.AsyncClient) -> None:
    made = await _sunday_series(api)
    maya = await world.player("Maya Solo")
    mine = await _join(api, made["coach"]["providerId"], maya)
    player_id = (await db.db.query("SELECT id FROM players WHERE user_id = $1", [maya["userId"]]))[0]["id"]
    await api.post(f"/v1/coach/sessions/{made['sessions'][0]['id']}/invites", headers=made["phone"], json={"playerId": player_id})
    solo = await api.post(f"/v1/coach/sessions/{made['sessions'][1]['id']}/invites", headers=made["phone"], json={"playerId": player_id})
    accepted = await api.post(f"/v1/bookings/{solo.json()['bookingId']}/accept-invite", headers=mine, json={"method": "cash"})
    assert accepted.status_code == 200, accepted.text[:200]
    rows = [i for i in await _listed(api, mine, made["start"], made["end"]) if i["link"]["bookingId"]]
    assert len(rows) == 2
    assert all(r["series"] is None for r in rows)
    assert any(r["isInvite"] for r in rows) and any(not r["isInvite"] for r in rows)


async def test_decline_whole_series_at_once(api: httpx.AsyncClient) -> None:
    made = await _sunday_series(api)
    maya = await world.player("Maya Decline")
    mine = await _join(api, made["coach"]["providerId"], maya)
    player_id = (await db.db.query("SELECT id FROM players WHERE user_id = $1", [maya["userId"]]))[0]["id"]
    for session in made["sessions"]:
        await api.post(f"/v1/coach/sessions/{session['id']}/invites", headers=made["phone"], json={"playerId": player_id})
    before = await _listed(api, mine, made["start"], made["end"])
    first = next(i for i in before if i["link"]["bookingId"])["series"]["firstBookingId"]
    declined = await api.post(f"/v1/bookings/{first}/decline-invite", headers=mine, json={"allInSeries": True})
    assert declined.status_code == 200, declined.text[:200]
    after = await _listed(api, mine, made["start"], made["end"])
    assert [i for i in after if i["link"]["bookingId"]] == []
