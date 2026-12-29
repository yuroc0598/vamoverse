import datetime

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone, refusal


async def _coach(api: httpx.AsyncClient) -> dict:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET timezone = 'America/Los_Angeles' WHERE id = $1", [coach["providerId"]])
    phone = await on_the_phone(coach)
    return {"coach": coach, "phone": phone}


async def _week(api: httpx.AsyncClient) -> dict:
    made = await _coach(api)
    phone = made["phone"]
    coach = made["coach"]
    group = await world.lesson(coach, title="Clinic", methods=["cash"], priceCents=4000, startDate=world.in_days(2), startTime="18:00")
    opened = await world.lesson(
        coach, title="Private", kind="private", capacity=1, methods=["cash"], priceCents=9000, startDate=world.in_days(2), startTime="16:00"
    )
    overlap = await world.lesson(
        coach, title="Morning private", kind="private", capacity=1, methods=["cash"], priceCents=9000, startDate=world.in_days(1), startTime="10:00"
    )

    maya = await world.player("Maya Week")
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE user_id = $1", [maya["userId"]])
    group_session = (await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]]))[0]["id"]
    await world.booked(maya, group_session, method="cash")
    overlap_session = (await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [overlap["offering"]["id"]]))[0]["id"]
    leo = await world.player("Leo Week")
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE user_id = $1", [leo["userId"]])
    await world.booked(leo, overlap_session, method="cash")
    camp = await world.camp(coach, capacity=10, schedule={"startDate": world.in_days(1), "endDate": world.in_days(3), "startTime": "09:00", "endTime": "12:00"})
    open_session = (await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [opened["offering"]["id"]]))[0]["id"]
    return {"coach": coach, "phone": phone, "group": group_session, "open": open_session, "event": camp["event"]["id"]}


async def test_days_list_titles_kinds_who_camps(api: httpx.AsyncClient) -> None:
    made = await _week(api)
    start = world.in_days(0)
    found = await api.get("/v1/coach/calendar/days", headers=made["phone"], params={"from": start, "to": world.in_days(3)})
    assert found.status_code == 200
    body = found.json()
    assert (body["timezone"], body["today"], len(body["days"])) == ("America/Los_Angeles", start, 4)
    assert (body["days"][0]["isToday"], body["days"][0]["emptyText"], body["days"][0]["items"]) == (True, "Nothing on today.", [])
    assert body["days"][0]["title"].startswith("Today · ")
    assert body["days"][1]["title"].startswith("Tomorrow · ")
    kinds = [(i["kind"], i["title"], i["timeText"]) for i in body["days"][2]["items"]]
    assert ("camp", "Summer Camp", "9:00 AM – 12:00 PM") in kinds
    assert ("lesson", "Private", "4:00 – 5:00 PM") in kinds
    assert ("group_lesson", "Clinic", "6:00 – 7:00 PM") in kinds
    by_kind = {i["kind"]: i for i in body["days"][2]["items"]}
    assert by_kind["camp"]["who"] == "0 of 10" and by_kind["camp"]["dayText"] == "Day 2 of 3"
    assert by_kind["camp"]["link"]["eventId"] == made["event"]
    assert by_kind["lesson"]["open"] is True and by_kind["lesson"]["who"] == "No one booked yet"
    assert by_kind["group_lesson"]["who"] == "1 of 2"
    assert sorted(i["who"] for i in body["days"][1]["items"]) == ["0 of 10", "Leo Week"]
    long = await api.get("/v1/coach/calendar/days", headers=made["phone"], params={"from": world.in_days(0), "to": world.in_days(60)})
    assert refusal(long)[2] == "range_invalid"


async def test_weeks_sum_hours_counts_camps(api: httpx.AsyncClient) -> None:
    made = await _week(api)
    today = world.now_la().date().isoformat()
    found = await api.get(
        "/v1/coach/calendar/weeks",
        headers=made["phone"],
        params={"from": today, "count": 2, "weekStart": world.api_weekday(today)},
    )
    assert found.status_code == 200
    weeks = found.json()["weeks"]
    assert (weeks[0]["hours"], weeks[0]["counts"], weeks[0]["events"], weeks[0]["emptyText"]) == ("2 h on court", "1 lesson · 1 group lesson", None, None)
    assert weeks[0]["notBooked"].endswith("Summer Camp (no sign-ups yet)")
    assert weeks[0]["title"].startswith("This week · ")
    assert (weeks[1]["hours"], weeks[1]["counts"], weeks[1]["emptyText"]) == (None, None, "Nothing booked")
    assert weeks[1]["title"].startswith("Next week · ")


async def test_nav_tabs_add_money_notice(api: httpx.AsyncClient) -> None:
    made = await _week(api)
    nav = (await api.get("/v1/coach/nav", headers=made["phone"])).json()
    assert nav["tabs"] == [
        {"key": "calendar", "label": "Calendar", "badge": None},
        {"key": "lessons", "label": "Lessons", "badge": None},
        {"key": "events", "label": "Camps & tournaments", "badge": None},
        {"key": "money", "label": "Money", "badge": None},
    ]
    assert [a["label"] for a in nav["add"]] == ["Private lessons", "Group lessons", "Paid hitting", "Camps", "Tournaments"]
    assert [m["label"] for m in nav["menu"]] == ["Settings", "How you get paid", "Calendar sync"]
    assert nav["moneyNotice"] == "Set up card payments to take cards and sell packages"
    hitter = await world.coach("Hana Hitter")
    await db.db.query("UPDATE providers SET offers_hitting = true, offers_coaching = false WHERE id = $1", [hitter["providerId"]])
    hitter_nav = (await api.get("/v1/coach/nav", headers=await on_the_phone(hitter))).json()
    assert [t["key"] for t in hitter_nav["tabs"]] == ["calendar", "hitting", "money"]
    assert hitter_nav["add"] == [{"key": "hitting", "label": "Paid hitting"}]


async def test_own_booking_shows_your_booking_not_work(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    coach = made["coach"]
    other = await world.coach("Coach Bo")
    await db.db.query("UPDATE providers SET timezone = 'America/Los_Angeles' WHERE id = $1", [other["providerId"]])
    lesson = await world.lesson(other, title="Serve clinic", methods=["cash"], priceCents=3000, startDate=world.in_days(1), startTime="08:00")
    session = (await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]]))[0]["id"]
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE user_id = $1", [coach["userId"]])
    await world.booked(coach, session, method="cash")
    day = world.in_days(1)
    days = (await api.get("/v1/coach/calendar/days", headers=made["phone"], params={"from": day, "to": day})).json()["days"]
    assert [(i["kind"], i["kindLabel"], i["title"], i["who"], i["timeText"]) for i in days[0]["items"]] == [
        ("booking", "Your booking", "Serve clinic · Coach Bo", "Alex Rivera", "8:00 – 9:00 AM")
    ]
    weeks = (await api.get("/v1/coach/calendar/weeks", headers=made["phone"], params={"from": day, "count": 1, "weekStart": world.api_weekday(day)})).json()[
        "weeks"
    ]
    assert (weeks[0]["hours"], weeks[0]["emptyText"]) == (None, "Nothing booked")


async def test_week_names_unbooked_lessons(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    await world.lesson(made["coach"], kind="private", title="Private", capacity=1, startDate=world.in_days(1), startTime="08:00", durationMinutes=60)
    await world.lesson(made["coach"], kind="private", title="Private", capacity=1, startDate=world.in_days(1), startTime="10:00", durationMinutes=60)
    await world.lesson(made["coach"], title="Clinic", capacity=8, startDate=world.in_days(2), startTime="18:00")
    today = world.now_la().date().isoformat()
    weeks = (
        await api.get("/v1/coach/calendar/weeks", headers=made["phone"], params={"from": today, "count": 2, "weekStart": world.api_weekday(today)})
    ).json()["weeks"]
    assert (weeks[0]["hours"], weeks[0]["counts"], weeks[0]["notBooked"], weeks[0]["emptyText"]) == (
        None,
        None,
        "Not booked yet: 2 lessons · 1 group lesson",
        None,
    )
    assert (weeks[1]["notBooked"], weeks[1]["emptyText"]) == (None, "Nothing booked")


async def test_week_counts_open_times(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    await world.lesson(
        made["coach"],
        kind="private",
        title="Private",
        capacity=1,
        priceCents=0,
        methods=[],
        startDate=world.in_days(2),
        startTime="09:00",
        durationMinutes=60,
        slotsPerDay=3,
    )
    day = world.in_days(1)
    weeks = (await api.get("/v1/coach/calendar/weeks", headers=made["phone"], params={"from": day, "count": 1, "weekStart": world.api_weekday(day)})).json()[
        "weeks"
    ]
    assert (weeks[0]["openTimes"], weeks[0]["notConfirmed"]) == (3, None)


async def test_started_session_leaves_not_booked_empty(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    lesson = await world.lesson(made["coach"], kind="private", title="Private", capacity=1, startDate=world.in_days(1), startTime="08:00")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session["id"]])
    [day] = await db.db.query("SELECT to_char(starts_at, 'YYYY-MM-DD') AS d FROM sessions WHERE id = $1", [session["id"]])
    weeks = (
        await api.get("/v1/coach/calendar/weeks", headers=made["phone"], params={"from": day["d"], "count": 1, "weekStart": world.api_weekday(day["d"])})
    ).json()["weeks"]
    assert (weeks[0]["notBooked"], weeks[0]["emptyText"]) == (None, "Nothing booked")


async def test_open_slots_later_today_partial(api: httpx.AsyncClient) -> None:

    made = await _coach(api)
    zone, now = world.where_it_is_noon()
    await db.db.query("UPDATE providers SET timezone = $2 WHERE id = $1", [made["coach"]["providerId"], zone])
    start = (now - datetime.timedelta(hours=3)).strftime("%H:00")
    slots = {
        "kind": "private",
        "title": "Open times",
        "capacity": 1,
        "priceCents": 0,
        "methods": [],
        "slotsPerDay": 5,
        "durationMinutes": 60,
        "startDate": now.date().isoformat(),
        "startTime": start,
    }
    created = await api.post("/v1/coach/offerings", headers=made["phone"], json=slots)
    assert created.status_code == 201, created.text[:200]
    assert 1 <= created.json()["sessionsCreated"] < 5
    rows = await db.db.query("SELECT starts_at FROM sessions WHERE offering_id = $1", [created.json()["offering"]["id"]])
    assert all(r["starts_at"] > world.now_utc() for r in rows)
    early = now - datetime.timedelta(hours=5)
    gone = await api.post(
        "/v1/coach/offerings",
        headers=made["phone"],
        json={**slots, "startDate": early.date().isoformat(), "startTime": early.strftime("%H:00"), "slotsPerDay": 1},
    )
    assert refusal(gone)[2] == "start_passed"
