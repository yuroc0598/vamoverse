import httpx

from app.core import db
from app.domains.schedule.service.start_times import usual_start
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories.conftest import business_at


async def _coach(api: httpx.AsyncClient) -> dict:
    coach = await world.coach()
    phone = await on_the_phone(coach)
    return {"coach": coach, "phone": phone}


def _lesson(day: str, **over) -> dict:
    body = {
        "kind": "private",
        "title": "Private lesson",
        "capacity": 1,
        "priceCents": 9000,
        "methods": ["cash"],
        "startDate": day,
        "startTime": "18:00",
        "durationMinutes": 60,
    }
    body.update(over)
    return body


async def _create(api: httpx.AsyncClient, phone: dict, body: dict, tag: str) -> httpx.Response:
    return await api.post("/v1/coach/offerings", headers={**phone, "Idempotency-Key": f"off-{tag}"}, json=body)


async def _code(api: httpx.AsyncClient, coach_id: str) -> str:
    return (await db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [coach_id]))[0]["code"]


async def test_lessons_tab_once_weekly_hitting(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    coach = made["coach"]
    await world.lesson(
        coach,
        title="Tuesday group",
        methods=["cash"],
        priceCents=4000,
        startDate=world.in_days(1),
        startTime="20:00",
        durationMinutes=90,
        repeatWeekdays=[world.api_weekday(world.in_days(1))],
    )
    await world.lesson(coach, kind="private", title="Morning private", capacity=1, startDate=world.in_days(1), startTime="10:00")
    once = (
        await api.get("/v1/coach/offerings-overview", headers=phone, params={"kind": "lessons", "locationName": "Central Park Courts", "schedule": "once"})
    ).json()
    assert once["offerings"] == []
    assert once["upcoming"][0]["items"][0]["title"] == "Morning private"
    weekly = (
        await api.get("/v1/coach/offerings-overview", headers=phone, params={"kind": "lessons", "locationName": "Central Park Courts", "schedule": "weekly"})
    ).json()
    assert weekly["offerings"][0]["title"] == "Tuesday group"
    assert weekly["offerings"][0]["summary"].endswith("8:00 – 9:30 PM · $40")
    assert (weekly["addLabel"], weekly["upcomingEmpty"]) == ("Add a lesson", "Nothing coming up.")
    hitting = (
        await api.get("/v1/coach/offerings-overview", headers=phone, params={"kind": "hitting", "locationName": "Central Park Courts", "schedule": "weekly"})
    ).json()
    assert (hitting["upcoming"], hitting["offerings"], hitting["offeringsEmpty"], hitting["addLabel"]) == (
        [],
        [],
        "No weekly paid hitting times yet.",
        "Add paid hitting times",
    )
    hosted = await api.get("/v1/host/events", headers=phone)
    assert hosted.status_code == 200


async def test_create_books_student_and_plain_stays_open(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    maya = await world.player("Maya Create")
    joined = await api.post("/v1/me/coaches", headers=await on_the_phone(maya), json={"code": await _code(api, made["coach"]["providerId"])})
    assert joined.status_code in (200, 201)
    player_id = (await db.db.query("SELECT id FROM players WHERE user_id = $1", [maya["userId"]]))[0]["id"]
    created = await _create(api, phone, _lesson(world.in_days(3), forPlayerId=player_id), "with-student")
    assert created.status_code == 201, created.text[:200]
    assert created.json()["sessionId"]
    assert created.json()["booking"]["status"] == "invited"
    roster = await api.get(f"/v1/coach/sessions/{created.json()['sessionId']}/roster", headers=phone)
    assert [r["playerName"] for r in roster.json()["items"]] == ["Maya Create"]
    plain = await _create(api, phone, _lesson(world.in_days(3), startTime="10:00"), "plain")
    assert plain.json()["sessionId"] and plain.json()["booking"] is None


async def test_create_for_hitting_group_refused(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    await db.db.query("UPDATE providers SET offers_hitting = true WHERE id = $1", [made["coach"]["providerId"]])
    maya = await world.player("Maya Hit")
    joined = await api.post("/v1/me/coaches", headers=await on_the_phone(maya), json={"code": await _code(api, made["coach"]["providerId"])})
    assert joined.status_code in (200, 201)
    player_id = (await db.db.query("SELECT id FROM players WHERE user_id = $1", [maya["userId"]]))[0]["id"]
    hit = await _create(api, phone, _lesson(world.in_days(3), kind="hitting", title="Hitting", startTime="11:00", forPlayerId=player_id), "for-hit")
    assert hit.json()["booking"]["status"] == "invited"
    assert hit.json()["offering"]["visibility"] == "invite"
    grp = await _create(api, phone, _lesson(world.in_days(3), kind="group", title="Group", capacity=6, startTime="12:00", forPlayerId=player_id), "for-grp")
    assert refusal(grp)[2] == "student_kind"


async def test_create_refuses_stranger_missing_open_slots(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    stranger = await world.player("Sam Stranger")
    stranger_id = (await db.db.query("SELECT id FROM players WHERE user_id = $1", [stranger["userId"]]))[0]["id"]
    denied = await _create(api, phone, _lesson(world.in_days(3), forPlayerId=stranger_id), "stranger")
    assert refusal(denied)[0:2] == (403, "forbidden")
    assert denied.json()["error"]["message"] == "Connect with Sam Stranger first."
    missing = await _create(api, phone, _lesson(world.in_days(3), forPlayerId="ply_missing"), "missing")
    assert missing.status_code == 404
    maya = await world.player("Maya Joined")
    joined = await api.post("/v1/me/coaches", headers=await on_the_phone(maya), json={"code": await _code(api, made["coach"]["providerId"])})
    assert joined.status_code in (200, 201)
    player_id = (await db.db.query("SELECT id FROM players WHERE user_id = $1", [maya["userId"]]))[0]["id"]
    slots = await _create(api, phone, _lesson(world.in_days(3), repeatWeekdays=[2], holidays="keep", slotsPerDay=3, forPlayerId=player_id), "slots-student")
    assert refusal(slots)[2] == "student_kind"
    assert (await db.db.query("SELECT count(*)::int AS n FROM offerings WHERE provider_id = $1", [made["coach"]["providerId"]]))[0]["n"] == 0


async def test_create_conflict_leaves_nothing_behind(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    coach_id = made["coach"]["providerId"]
    code = await _code(api, coach_id)
    maya = await world.player("Maya AllOr")
    leo = await world.player("Leo AllOr")
    for person in (maya, leo):
        joined = await api.post("/v1/me/coaches", headers=await on_the_phone(person), json={"code": code})
        assert joined.status_code in (200, 201)
    maya_id = (await db.db.query("SELECT id FROM players WHERE user_id = $1", [maya["userId"]]))[0]["id"]
    leo_id = (await db.db.query("SELECT id FROM players WHERE user_id = $1", [leo["userId"]]))[0]["id"]
    first = await _create(api, phone, _lesson(world.in_days(3), forPlayerId=maya_id), "allor-1")
    assert first.status_code == 201
    clash = await _create(api, phone, _lesson(world.in_days(3), title="Second", forPlayerId=leo_id), "allor-2")
    assert clash.status_code == 409
    assert [o["title"] for o in await db.db.query("SELECT title FROM offerings WHERE provider_id = $1", [coach_id])] == ["Private lesson"]
    roster = await api.get(f"/v1/coach/sessions/{first.json()['sessionId']}/roster", headers=phone)
    assert [(r["playerName"], r["status"]) for r in roster.json()["items"]] == [("Maya AllOr", "invited")]


async def test_empty_lessons_tab_line(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    assert (
        await api.get("/v1/coach/offerings-overview", headers=phone, params={"kind": "lessons", "locationName": "Central Park Courts", "schedule": "once"})
    ).json() == {
        **(
            await api.get("/v1/coach/offerings-overview", headers=phone, params={"kind": "lessons", "locationName": "Central Park Courts", "schedule": "once"})
        ).json(),
        "upcoming": [],
        "offerings": [],
        "emptyText": "No one-time lessons coming up.",
    }
    assert (
        await api.get("/v1/coach/offerings-overview", headers=phone, params={"kind": "lessons", "locationName": "Central Park Courts", "schedule": "weekly"})
    ).json()["emptyText"] == "No weekly lessons yet."
    await world.lesson(made["coach"], title="Clinic", startDate=world.in_days(2))
    again = (
        await api.get("/v1/coach/offerings-overview", headers=phone, params={"kind": "lessons", "locationName": "Central Park Courts", "schedule": "once"})
    ).json()
    assert (again["emptyText"], again["offerings"], again["offeringsEmpty"]) == (None, [], None)
    assert again["upcoming"][0]["items"][0]["title"] == "Clinic"


async def test_usual_start_common_booked_series_rule_default(api: httpx.AsyncClient) -> None:

    made = await _coach(api)
    coach_id = made["coach"]["providerId"]
    assert await usual_start(db.db, coach_id) == "18:00"
    await world.lesson(
        made["coach"],
        title="Open times",
        kind="private",
        capacity=1,
        startTime="16:00",
        repeatWeekdays=[1, 2, 3, 4, 5],
        slotsPerDay=3,
        startDate=world.in_days(1),
        allowOverlap=True,
    )
    assert await usual_start(db.db, coach_id) == "16:00"
    five = await world.lesson(made["coach"], title="Clinic 5", capacity=4, startTime="17:00", startDate=world.in_days(4))
    seven = await world.lesson(made["coach"], title="Clinic 7", capacity=4, startTime="19:00", startDate=world.in_days(5))
    ann = await world.player("Ann Usual")
    bo = await world.player("Bo Usual")
    for person in (ann, bo):
        await db.db.query("UPDATE players SET tier = 'intermediate' WHERE user_id = $1", [person["userId"]])
    seven_session = (await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [seven["offering"]["id"]]))[0]["id"]
    five_session = (await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [five["offering"]["id"]]))[0]["id"]
    await world.booked(ann, seven_session, method="cash")
    await world.booked(bo, five_session, method="cash")
    assert await usual_start(db.db, coach_id) == "17:00"
    later = await world.lesson(made["coach"], title="Clinic 7 again", capacity=4, startTime="19:00", startDate=world.in_days(6))
    cy = await world.player("Cy Usual")
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE user_id = $1", [cy["userId"]])
    later_session = (await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [later["offering"]["id"]]))[0]["id"]
    await world.booked(cy, later_session, method="cash")
    assert await usual_start(db.db, coach_id) == "19:00"


async def test_days_carry_can_add_and_add_start(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    business_at(world.utc_stamp(world.today(), "10:00") + ".000Z")
    phone = made["phone"]
    body = (await api.get("/v1/coach/calendar/days", headers=phone, params={"from": world.in_days(-2), "to": world.in_days(1)})).json()
    assert [(d["date"], d["canAdd"]) for d in body["days"]] == [
        (world.in_days(-2), False),
        (world.in_days(-1), False),
        (world.in_days(0), True),
        (world.in_days(1), True),
    ]
    assert body["days"][2]["addStart"] == {"date": world.in_days(0), "time": "18:00"}
    assert all(d["canAdd"] == (d["addStart"] is not None) for d in body["days"])


async def test_open_slots_create_later_today_past_refused(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    day = world.in_days(1)
    slots = {
        "kind": "private",
        "title": "Open times",
        "capacity": 1,
        "priceCents": 0,
        "methods": [],
        "slotsPerDay": 4,
        "durationMinutes": 60,
        "startDate": day,
        "startTime": "10:00",
    }
    created = await _create(api, phone, slots, "slots-ok")
    assert created.json()["sessionsCreated"] == 4
    past = await _create(api, phone, {**slots, "startDate": world.in_days(-1), "startTime": "06:00"}, "slots-past")
    assert refusal(past)[2] == "start_passed"
    one = await _create(api, phone, {**slots, "startDate": world.in_days(-1), "slotsPerDay": 1}, "slots-one")
    assert refusal(one)[2] == "start_passed"


async def test_invites_hold_seat_not_confirmed(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    maya = await world.player("Maya Invite")
    joined = await api.post("/v1/me/coaches", headers=await on_the_phone(maya), json={"code": await _code(api, made["coach"]["providerId"])})
    assert joined.status_code in (200, 201)
    player_id = (await db.db.query("SELECT id FROM players WHERE user_id = $1", [maya["userId"]]))[0]["id"]
    created = await _create(api, phone, _lesson(world.in_days(2), forPlayerId=player_id), "invite-seat")
    assert created.json()["booking"]["status"] == "invited"
    today = world.in_days(0)
    weeks = (await api.get("/v1/coach/calendar/weeks", headers=phone, params={"from": today, "count": 1, "weekStart": world.api_weekday(today)})).json()[
        "weeks"
    ]
    assert (weeks[0]["hours"], weeks[0]["counts"], weeks[0]["notBooked"], weeks[0]["emptyText"]) == (None, None, "Not booked yet: 1 not confirmed", None)
    got = await api.get(f"/v1/coach/sessions/{created.json()['sessionId']}", headers=phone)
    assert (got.json()["seatsTaken"], got.json()["invitedCount"]) == (1, 1)


async def test_semi_private_size_limits(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    for slot, (capacity, ok) in enumerate(((1, False), (2, True), (4, True), (5, False))):
        answer = await _create(
            api, made["phone"], _lesson(world.in_days(2), kind="semi_private", capacity=capacity, startTime=f"{9 + slot:02d}:00"), f"semi-{capacity}"
        )
        if ok:
            assert answer.status_code == 201, answer.text[:200]
        else:
            assert refusal(answer) == (400, "bad_request", None), answer.text[:200]
            assert "2–4 players" in answer.json()["error"]["message"]
