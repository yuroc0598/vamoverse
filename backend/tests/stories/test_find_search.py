import re

import httpx

from app.core import db
from tests import world
from tests.stories.conftest import keyed
from tests.stories.people import book, coach, player, player_id


def day(n: int) -> str:
    return world.in_days(n)


async def search(api: httpx.AsyncClient, headers: dict | None, **params) -> dict:
    found = await api.get("/v1/search", headers=headers, params=params)
    assert found.status_code == 200, found.text[:300]
    return found.json()


async def invite_code(api: httpx.AsyncClient, coach_headers: dict) -> str:
    page = (await api.get("/v1/coach/invite-page", headers=coach_headers)).json()["inviteUrl"]
    return re.search(r"invite=([0-9a-f]+)", page).group(1)


async def make_camp(api: httpx.AsyncClient, coach_headers: dict, title: str, audience: str, start_in: int, **extra) -> str:
    start = day(start_in)
    end = world.in_days(start_in + 2)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": title,
            "audience": audience,
            "capacity": 10,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": [],
            "options": [{"label": "Whole week", "priceCents": 0}],
            **extra,
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    return event_id


async def test_search_level_fit_and_needs_ok(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await coach("Alex Rivera")
    await world.lesson(teacher, title="Intermediate Clinic", capacity=6, levelTiers=["intermediate"])
    await world.lesson(teacher, title="Advanced Group", capacity=6, levelTiers=["advanced"], startTime="08:00")
    _, maya_headers = await player("Maya")
    fits = await search(api, maya_headers)
    assert fits["level"] == {"forName": "Maya", "text": "Intermediate"}
    assert [s["title"] for s in fits["sessions"]] == ["Intermediate Clinic"]
    assert fits["sessions"][0]["kind"] == "session"
    assert fits["sessions"][0]["providerName"] == "Alex Rivera"
    assert fits["sessions"][0]["spotsText"] == "6 spots left"
    assert fits["sessions"][0]["priceText"] == "Free"
    assert fits["sessions"][0]["needsOk"] is None
    assert fits["sessions"][0]["kidsOnly"] is False
    everything = await search(api, maya_headers, matchLevel=False)
    assert [(s["title"], s["needsOk"]) for s in everything["sessions"]] == [
        ("Advanced Group", "Alex will need to OK it"),
        ("Intermediate Clinic", None),
    ]
    assert everything["people"][0]["name"] == "Alex Rivera"
    assert everything["people"][0]["roleLabel"] == "Coach"
    assert re.match(r"^Next open: [A-Z][a-z]{2} \d{1,2}:\d{2} [AP]M$", everything["people"][0]["nextOpenText"])


async def test_search_hides_full_mixed_doubles_side(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await coach("Alex Rivera")
    await world.lesson(teacher, title="Mixed Doubles", discipline="mixed_doubles", capacity=4)
    w1, w1_headers = await player("W1")
    w2, w2_headers = await player("W2")
    w3, w3_headers = await player("W3")
    m1, m1_headers = await player("M1")
    for person, headers, gender in ((w1, w1_headers, "female"), (w2, w2_headers, "female"), (w3, w3_headers, "female"), (m1, m1_headers, "male")):
        rated = await api.patch(f"/v1/players/{await player_id(person['userId'])}", headers=keyed(headers), json={"gender": gender})
        assert rated.status_code == 200, rated.text[:200]
    session_id = (await search(api, w1_headers))["sessions"][0]["sessionId"]
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id LIKE 'off_%' ORDER BY starts_at LIMIT 1")
    assert session_id == row["id"]
    await book(api, w1, session_id)
    await book(api, w2, session_id)
    assert (await search(api, w3_headers))["sessions"] == []
    [row] = (await search(api, m1_headers))["sessions"]
    assert (row["title"], row["spotsText"]) == ("Mixed Doubles", "2 spots left")


async def test_search_booked_marks_viewer_family_only(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await coach("Alex Rivera")
    await world.lesson(teacher, title="Saturday Clinic", capacity=6, audience="all")
    maya, maya_headers = await player("Maya")
    dave, dave_headers = await player("Dave")
    kid = await api.post(
        "/v1/players",
        headers=keyed(dave_headers),
        json={"displayName": "Mia Leaf", "birthDate": "2015-03-03", "guardianConsent": True, "level": {"tier": "beginner"}},
    )
    assert kid.status_code == 201, kid.text[:300]
    session_id = (await search(api, maya_headers))["sessions"][0]["sessionId"]
    assert (await search(api, maya_headers))["sessions"][0]["booked"] is False
    await book(api, maya, session_id)
    assert (await search(api, maya_headers))["sessions"][0]["booked"] is True
    assert (await search(api, dave_headers))["sessions"][0]["booked"] is False
    guest = await api.get("/v1/search", params={})
    assert guest.json()["sessions"][0]["booked"] is False
    _, coach_headers = await coach("Watching Coach")
    watched = await search(api, coach_headers)
    assert watched["sessions"][0]["booked"] is False
    [maya_player] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [maya["userId"]])
    await db.db.query("UPDATE bookings SET status = 'invited' WHERE session_id = $1 AND player_id = $2", [session_id, maya_player["id"]])
    assert (await search(api, maya_headers))["sessions"][0]["booked"] is False
    await db.db.query("UPDATE bookings SET status = 'confirmed' WHERE session_id = $1 AND player_id = $2", [session_id, maya_player["id"]])
    await book(api, dave, session_id, playerIds=[kid.json()["id"]])
    assert (await search(api, dave_headers))["sessions"][0]["booked"] is True


async def test_search_uses_kid_rating_hides_adults(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await coach("Alex Rivera")
    await world.lesson(teacher, title="Green Ball", audience="juniors", capacity=8, levelTiers=["green_ball"])
    await world.lesson(teacher, title="Adult Clinic", capacity=8, startTime="08:00")
    _, dave_headers = await player("Dave")
    kid = await api.post(
        "/v1/players",
        headers=keyed(dave_headers),
        json={"displayName": "Mia", "birthDate": "2015-03-03", "guardianConsent": True, "level": {"tier": "green_ball"}},
    )
    assert kid.status_code == 201, kid.text[:300]
    result = await search(api, dave_headers, forPlayerId=kid.json()["id"])
    assert result["level"] == {"forName": "Mia", "text": "Green ball"}
    assert [(s["title"], s["kidsOnly"]) for s in result["sessions"]] == [("Green Ball", True)]


async def test_search_filters_people_by_what_day(api: httpx.AsyncClient, database: db.Db) -> None:
    _, alex_headers = await coach("Alex Rivera")
    sam, sam_headers = await coach("Sam Okafor")
    hitting = await api.patch("/v1/coach/settings", headers=keyed(sam_headers), json={"offersHitting": True, "offersCoaching": False})
    assert hitting.status_code == 200, hitting.text[:200]
    target = day(3)
    await world.lesson(sam, kind="hitting", title="Hitting", capacity=1, startDate=target)
    found = await search(api, alex_headers, what=["hitting"])
    assert [(p["name"], p["roleLabel"]) for p in found["people"]] == [("Sam Okafor", "Paid hitter")]
    assert [p["name"] for p in (await search(api, alex_headers))["people"]] == ["Sam Okafor"]
    weekday = world.api_weekday(target)
    other = (weekday + 1) % 7
    assert (await search(api, alex_headers, what=["hitting"], days=[other]))["people"] == []
    assert len((await search(api, alex_headers, what=["hitting"], days=[weekday]))["people"]) == 1


async def test_search_your_coaches_and_camp_cards(api: httpx.AsyncClient, database: db.Db) -> None:
    _, teacher_headers = await coach("Alex Rivera")
    _, maya_headers = await player("Maya")
    joined = await api.post("/v1/me/coaches", headers=keyed(maya_headers), json={"code": await invite_code(api, teacher_headers)})
    assert joined.status_code == 201, joined.text[:300]
    event_id = await make_camp(api, teacher_headers, "Winter Camp", "adults", 14)
    result = await search(api, maya_headers, what=["camp"])
    assert result["yourCoaches"] == [{"name": "Alex Rivera", "slug": "alex-rivera"}] or [c["name"] for c in result["yourCoaches"]] == ["Alex Rivera"]
    [camp] = result["sessions"]
    assert camp["kind"] == "camp" and camp["eventId"] == event_id and camp["title"] == "Winter Camp"
    assert camp["priceText"] == "Free" and camp["link"] == f"/e/{event_id}"


async def test_coach_page_open_times_groups_ask(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Alex Rivera")
    hitting = await api.patch("/v1/coach/settings", headers=keyed(teacher_headers), json={"offersHitting": True})
    assert hitting.status_code == 200, hitting.text[:200]
    weekday = world.api_weekday(day(2))
    await world.lesson(teacher, title="Tue Group", capacity=6, repeatWeekdays=[weekday], endDate=day(30), priceCents=4000, methods=["cash"])
    await world.lesson(teacher, kind="hitting", title="Hitting", capacity=1, startDate=day(3), startTime="09:00")
    _, maya_headers = await player("Maya")
    page = (await api.get("/v1/coaches/alex-rivera", headers=maya_headers)).json()
    assert page["roleLabel"] == "Coach · Paid hitter"
    assert page["ask"] == {"providerId": teacher["providerId"]}
    slots = [s for d in page["openTimes"] for s in d["slots"]]
    [hit] = [s for s in slots if s["title"] == "Paid hitting"]
    assert hit["bookLabel"] == "Book" and hit["spotsLeft"] == 1
    group_slots = [s for s in slots if s["title"] == "Tue Group"]
    assert group_slots != []
    assert all(s["bookLabel"] == "Book" and s["priceText"] == "$40" for s in group_slots)
    [group] = [g for g in page["groups"] if g["title"] == "Tue Group"]
    assert re.match(r"^[A-Z][a-z]+days 6–7 PM$", group["subtitle"])
    assert group["priceText"] == "$40"
    own = (await api.get("/v1/coaches/alex-rivera", headers=teacher_headers)).json()
    assert own["ask"] is None


async def test_search_max_price_and_hitting_label(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Alex Rivera")
    hitting = await api.patch("/v1/coach/settings", headers=keyed(teacher_headers), json={"offersHitting": True})
    assert hitting.status_code == 200, hitting.text[:200]
    await world.lesson(teacher, kind="hitting", title="Hitting", capacity=1, startDate=day(3), priceCents=5000, methods=["cash"])
    await world.lesson(teacher, title="Pricey Group", capacity=6, priceCents=9000, methods=["cash"], startTime="08:00")
    _, maya_headers = await player("Maya")
    cheap = await search(api, maya_headers, what=["group", "hitting"], maxPriceCents=6000, matchLevel=False)
    assert [s["title"] for s in cheap["sessions"]] == ["Hitting"]
    assert [p["roleLabel"] for p in cheap["people"]] == ["Coach · Paid hitter"]
    groups = await search(api, maya_headers, what=["group"], maxPriceCents=6000)
    assert groups["people"] == []
    page = (await api.get("/v1/coaches/alex-rivera", headers=maya_headers)).json()
    slots = [s for d in page["openTimes"] for s in d["slots"]]
    assert next(s for s in slots if s["title"] == "Paid hitting")["bookLabel"] == "Book"


async def test_search_hides_camp_when_ages_miss(api: httpx.AsyncClient, database: db.Db) -> None:
    _, teacher_headers = await coach("Alex Rivera")
    event_id = await make_camp(api, teacher_headers, "Little Stars Camp", "juniors", 14, ageMin=8, ageMax=12)
    _, dave_headers = await player("Dave")
    this_year = int(world.today()[:4])
    teen = await api.post(
        "/v1/players",
        headers=keyed(dave_headers),
        json={"displayName": "Sam", "birthDate": f"{this_year - 14}-01-15", "guardianConsent": True, "level": {"tier": "intermediate"}},
    )
    kid = await api.post(
        "/v1/players",
        headers=keyed(dave_headers),
        json={"displayName": "Ivy", "birthDate": f"{this_year - 10}-01-15", "guardianConsent": True, "level": {"tier": "green_ball"}},
    )
    assert teen.status_code == 201 and kid.status_code == 201
    assert (await search(api, dave_headers, what=["camp"], forPlayerId=teen.json()["id"]))["sessions"] == []
    fit = await search(api, dave_headers, what=["camp"], forPlayerId=kid.json()["id"])
    assert [s["title"] for s in fit["sessions"]] == ["Little Stars Camp"]
    assert event_id is not None


async def test_find_search_pages_and_blank_player_is_self(api: httpx.AsyncClient, database: db.Db) -> None:

    teacher, _ = await coach("Page One")
    await world.lesson(teacher, title="Page Clinic")
    other, _ = await coach("Page Two")
    await world.lesson(other, title="Second Clinic")
    _, vera_headers = await player("Vera Pager")
    first = await api.get("/v1/search", headers=vera_headers, params={"limit": 1})
    assert first.status_code == 200, first.text[:300]
    assert len(first.json()["sessions"]) == 1
    assert first.json()["nextCursor"] is not None
    second = await api.get("/v1/search", headers=vera_headers, params={"limit": 1, "cursor": first.json()["nextCursor"]})
    assert second.status_code == 200, second.text[:300]
    assert second.json()["nextCursor"] is None
    everything = await api.get("/v1/search", headers=vera_headers)
    assert sorted(s["sessionId"] for s in first.json()["sessions"] + second.json()["sessions"]) == sorted(s["sessionId"] for s in everything.json()["sessions"])
    blank = await api.get("/v1/search", headers=vera_headers, params={"forPlayerId": ""})
    assert blank.status_code == 200, blank.text[:300]
    assert blank.json()["level"] == {"forName": "Vera Pager", "text": "Intermediate"}
    assert teacher["providerId"] is not None


async def test_search_marks_registered_camp_signed_up(api: httpx.AsyncClient, database: db.Db) -> None:
    _, teacher_headers = await coach("Signup Coach")
    event_id = await make_camp(api, teacher_headers, "Signup Camp", "all", 10)
    maya, maya_headers = await player("Maya Signup")
    detail = (await api.get(f"/v1/events/{event_id}", headers=maya_headers)).json()
    registered = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(maya_headers),
        json={"optionId": detail["options"][0]["id"], "playerId": maya["playerId"], "photoConsent": True},
    )
    assert registered.status_code == 201, registered.text[:300]
    found = await search(api, maya_headers, what=["camp"])
    [card] = [s for s in found["sessions"] if s.get("eventId") == event_id]
    assert card["booked"] is True
