import re
from datetime import UTC, date, datetime
from zoneinfo import ZoneInfo

import httpx

from app.core import db
from tests import world
from tests.stories.conftest import keyed
from tests.stories.people import book, coach, player
from tests.stories.test_find_search import make_camp, search


def day(n: int) -> str:
    return world.in_days(n)


def js_weekday(iso: str) -> int:
    return world.api_weekday(iso)


async def test_cards_typed_facts_soonest_first(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Alex Rivera")
    hitting = await api.patch("/v1/coach/settings", headers=keyed(teacher_headers), json={"offersHitting": True})
    assert hitting.status_code == 200, hitting.text[:200]
    await world.lesson(teacher, kind="private", title="Private slot", capacity=1, priceCents=7000, methods=["cash"], startDate=day(3), startTime="15:00")
    await world.lesson(teacher, kind="hitting", title="Hit slot", capacity=1, priceCents=6000, methods=["cash"], startDate=day(4), startTime="07:00")
    await world.lesson(
        teacher,
        kind="group",
        title="Weekly group",
        capacity=6,
        priceCents=4000,
        methods=["cash"],
        repeatWeekdays=[js_weekday(day(5))],
        endDate=day(30),
        startTime="18:00",
    )
    await world.lesson(teacher, kind="group", title="One-off clinic", capacity=8, priceCents=3000, methods=["cash"], startDate=day(6), startTime="10:00")
    event_id = await make_camp(api, teacher_headers, "Winter Camp", "adults", 10)
    _, maya_headers = await player("Maya Chen")
    result = await search(api, maya_headers)
    card = {s["title"]: s for s in result["sessions"]}
    priv = card["Private slot"]
    assert priv["kind"] == "session" and priv["lessonKind"] == "private"
    assert priv["typeText"] == "Private lesson · 1 player"
    assert priv["providerSlug"] == "alex-rivera" and priv["providerPhotoUrl"] is None
    assert priv["timezone"] == "America/Los_Angeles"
    assert priv["capacity"] == 1 and priv["spotsLeft"] == 1 and priv["availability"] == "open"
    assert priv["weekly"] is False and priv["recurrence"] is None and priv["dayCount"] is None
    assert priv["amountCents"] == 7000 and priv["amountIsFrom"] is False and priv["priceText"] == "$70"
    assert priv["target"] == {"kind": "session", "id": priv["sessionId"]} and priv["link"] == f"/s/{priv['sessionId']}"

    assert int((datetime.fromisoformat(priv["endsAt"]) - datetime.fromisoformat(priv["startsAt"])).total_seconds()) == 3600
    assert "3" in priv["rangeText"] and "4" in priv["rangeText"] and "PM" in priv["rangeText"]
    assert card["Hit slot"]["lessonKind"] == "hitting"
    assert card["Hit slot"]["typeText"] == "Paid hitting · 1 player"
    assert card["Hit slot"]["capacity"] == 1 and card["Hit slot"]["amountCents"] == 6000
    assert card["Weekly group"]["lessonKind"] == "group"
    assert card["Weekly group"]["typeText"] == "Group lesson · weekly · up to 6 players"
    assert card["Weekly group"]["weekly"] is True and isinstance(card["Weekly group"]["recurrence"], str)
    assert card["Weekly group"]["capacity"] == 6
    assert card["One-off clinic"]["lessonKind"] == "group"
    assert card["One-off clinic"]["typeText"] == "Group lesson · up to 8 players"
    assert card["One-off clinic"]["weekly"] is False and card["One-off clinic"]["recurrence"] is None
    camp_card = card["Winter Camp"]
    assert camp_card["kind"] == "camp" and camp_card["lessonKind"] is None
    assert camp_card["typeText"] == "Camp · 3 days" and camp_card["dayCount"] == 3
    assert camp_card["capacity"] is None and camp_card["endsAt"] is None
    assert camp_card["amountCents"] is None and camp_card["amountIsFrom"] is False and camp_card["availability"] == "open"
    assert camp_card["target"] == {"kind": "event", "id": event_id} and camp_card["link"] == f"/e/{event_id}"
    assert camp_card["providerSlug"] == "alex-rivera"
    starts = [s["startsAt"] or "9999" for s in result["sessions"]]
    assert starts == sorted(starts)
    assert len(result["sessions"]) <= 50


async def test_what_narrows_pair_reads_two(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Alex Rivera")
    hitting = await api.patch("/v1/coach/settings", headers=keyed(teacher_headers), json={"offersHitting": True})
    assert hitting.status_code == 200, hitting.text[:200]
    await world.lesson(teacher, kind="semi_private", title="Pair", capacity=2, priceCents=5000, methods=["cash"], startDate=day(3))
    await world.lesson(teacher, kind="hitting", title="Hit slot", capacity=1, startDate=day(4), startTime="07:00")
    _, maya_headers = await player("Maya Chen")
    only = await search(api, maya_headers, what=["semi_private"])
    assert [(s["title"], s["lessonKind"], s["typeText"]) for s in only["sessions"]] == [("Pair", "semi_private", "Group lesson · 2 players")]
    assert [s["title"] for s in (await search(api, maya_headers, what=["hitting"]))["sessions"]] == ["Hit slot"]


async def test_audience_adults_kids_all(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await coach("Alex Rivera")
    await world.lesson(teacher, title="Adults only", audience="adults", capacity=8, startDate=day(3), startTime="08:00")
    await world.lesson(teacher, title="Juniors only", audience="juniors", capacity=8, startDate=day(3), startTime="10:00")
    await world.lesson(teacher, title="Everyone", audience="all", capacity=8, startDate=day(3), startTime="12:00")
    _, maya_headers = await player("Maya Chen")
    assert [s["title"] for s in (await search(api, maya_headers, audience="adults", matchLevel=False, forPlayerId="none"))["sessions"]] == [
        "Adults only",
        "Everyone",
    ]
    assert [s["title"] for s in (await search(api, maya_headers, audience="kids", matchLevel=False, forPlayerId="none"))["sessions"]] == [
        "Juniors only",
        "Everyone",
    ]
    assert sorted(s["title"] for s in (await search(api, maya_headers, matchLevel=False, forPlayerId="none"))["sessions"]) == [
        "Adults only",
        "Everyone",
        "Juniors only",
    ]


async def test_for_player_separates_child_none_self_stranger(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await coach("Alex Rivera")
    await world.lesson(teacher, title="Green Ball", audience="juniors", capacity=8, levelTiers=["green_ball"], startDate=day(3), startTime="08:00")
    await world.lesson(teacher, title="Adult Clinic", audience="adults", capacity=8, startDate=day(3), startTime="10:00")
    _, dave_headers = await player("Dave Kim")
    kid = await api.post(
        "/v1/players",
        headers=keyed(dave_headers),
        json={"displayName": "Mia", "birthDate": "2015-03-03", "guardianConsent": True, "level": {"tier": "green_ball"}},
    )
    assert kid.status_code == 201, kid.text[:300]
    assert [s["title"] for s in (await search(api, dave_headers, forPlayerId=kid.json()["id"]))["sessions"]] == ["Green Ball"]
    nobody = await search(api, dave_headers, forPlayerId="none", matchLevel=False)
    assert nobody["level"] is None
    assert [s["title"] for s in nobody["sessions"]] == ["Green Ball", "Adult Clinic"]
    assert [s["title"] for s in (await search(api, dave_headers))["sessions"]] == ["Adult Clinic"]
    _, stranger_headers = await player("Sam Stranger")
    refused = await api.get("/v1/search", headers=stranger_headers, params={"forPlayerId": kid.json()["id"]})
    assert refused.status_code in (400, 403, 404), refused.text[:200]


async def test_occurrence_text_per_card(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Alex Rivera")

    def label(n: int) -> str:
        noon = date.fromisoformat(day(n))
        return datetime(noon.year, noon.month, noon.day, 12, tzinfo=UTC).astimezone(ZoneInfo("America/Los_Angeles")).strftime("%a, %b %-d")

    async def slot(title: str, start: str, minutes: int) -> None:
        await world.lesson(teacher, kind="private", title=title, capacity=1, startDate=day(3), startTime=start, durationMinutes=minutes)

    await slot("Early", "07:00", 60)
    await slot("Half past", "09:00", 90)
    await slot("Across noon", "11:00", 60)
    await slot("Evening", "17:00", 60)
    await world.lesson(
        teacher,
        kind="group",
        title="Weekly clinic",
        capacity=6,
        startDate=day(4),
        repeatWeekdays=[js_weekday(day(4))],
        endDate=day(12),
        startTime="18:30",
        durationMinutes=90,
    )
    event_id = await make_camp(api, teacher_headers, "Winter Camp", "all", 10)
    _, maya_headers = await player("Maya Chen")
    result = await search(api, maya_headers, matchLevel=False, forPlayerId="none")

    def by(title: str) -> list:
        return [c for c in result["sessions"] if c["title"] == title]

    assert by("Early")[0]["occurrenceText"] == f"{label(3)} · 7–8 AM"
    assert by("Half past")[0]["occurrenceText"] == f"{label(3)} · 9–10:30 AM"
    assert by("Across noon")[0]["occurrenceText"] == f"{label(3)} · 11 AM–12 PM"
    assert by("Evening")[0]["occurrenceText"] == f"{label(3)} · 5–6 PM"
    assert len(by("Weekly clinic")) > 0

    for c in by("Weekly clinic"):
        assert re.match(r"^[A-Z][a-z]{2}, [A-Z][a-z]{2} \d+ · 6:30–8 PM$", c["occurrenceText"]), c["occurrenceText"]
    assert len({c["occurrenceText"] for c in by("Weekly clinic")}) == len(by("Weekly clinic"))
    [camp_card] = [c for c in result["sessions"] if c["target"].get("id") == event_id]
    assert camp_card["occurrenceText"] is None and camp_card["endsAt"] is None
    assert by("Early")[0]["rangeText"].endswith("7:00 AM – 8:00 AM")
    for c in result["sessions"]:
        if c["kind"] == "session":
            assert c["occurrenceText"]


async def test_slot_uses_own_timezone(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await coach("Nina New York")
    await db.db.query("UPDATE providers SET timezone = 'America/New_York' WHERE id = $1", [teacher["providerId"]])
    await world.lesson(teacher, kind="private", title="East slot", capacity=1, startDate=day(3), startTime="07:00", durationMinutes=60)
    _, maya_headers = await player("Maya Chen")
    [card] = [c for c in (await search(api, maya_headers))["sessions"] if c["title"] == "East slot"]
    assert card["timezone"] == "America/New_York"
    assert card["occurrenceText"].endswith("· 7–8 AM")

    assert datetime.fromisoformat(card["startsAt"]).strftime("%H:%M") in ("11:00", "12:00")


async def test_open_waitlist_cancelled(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Alex Rivera")
    await world.lesson(teacher, title="Full slot", capacity=1, startDate=day(3), startTime="08:00")
    cancelled = await world.lesson(teacher, title="Cancelled slot", capacity=4, startDate=day(3), startTime="10:00")
    await world.lesson(teacher, title="Open slot", capacity=4, startDate=day(3), startTime="12:00")
    maya, _ = await player("Maya Chen")
    _, viewer_headers = await player("Viewer")
    full = next(s for s in (await search(api, viewer_headers))["sessions"] if s["title"] == "Full slot")
    await book(api, maya, full["sessionId"])
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [cancelled["offering"]["id"]])
    gone = await api.post(f"/v1/coach/sessions/{row['id']}/cancel", headers=keyed(teacher_headers), json={"reasonKey": "weather"})
    assert gone.status_code in (200, 201, 204), gone.text[:200]
    after = await search(api, viewer_headers)
    assert [(s["title"], s["availability"], s["spotsLeft"]) for s in after["sessions"]] == [
        ("Full slot", "waitlist", 0),
        ("Open slot", "open", 4),
    ]
    assert after["sessions"][0]["spotsText"] == "Full · waitlist"


async def test_blocks_and_deleted_hidden_before_cards(api: httpx.AsyncClient, database: db.Db) -> None:
    made = [await coach(name) for name in ("Alex A", "Blair B", "Casey C", "Drew D")]
    teachers = [m[0] for m in made]
    headers = [m[1] for m in made]
    for (teacher, _), title in zip(made, ("A slot", "B slot", "C slot", "D slot"), strict=True):
        await world.lesson(teacher, title=title, capacity=4, startDate=day(3), startTime="08:00")
    event_id = await make_camp(api, headers[2], "C camp", "adults", 10)
    assert event_id
    maya, maya_headers = await player("Maya Chen")
    seen = await search(api, maya_headers)
    assert sorted(s["title"] for s in seen["sessions"]) == ["A slot", "B slot", "C camp", "C slot", "D slot"]
    await db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teachers[0]["providerId"], maya["userId"]])
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [maya["userId"], teachers[1]["userId"]])
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [teachers[2]["userId"], maya["userId"]])
    await db.db.query("UPDATE users SET deleted_at = now() WHERE id = $1", [teachers[3]["userId"]])
    assert (await search(api, maya_headers))["sessions"] == []
    guest = await api.get("/v1/search", params={})
    assert sorted(s["title"] for s in guest.json()["sessions"]) == ["A slot", "B slot", "C camp", "C slot"]


async def test_filters_apply_before_fetch(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Alex Rivera")
    hitting = await api.patch("/v1/coach/settings", headers=keyed(teacher_headers), json={"offersHitting": True})
    assert hitting.status_code == 200, hitting.text[:200]
    target = js_weekday(day(13))
    flood_days = [d for d in range(7) if d != target]
    for i in range(50):
        await world.lesson(
            teacher,
            kind="group",
            title=f"Flood {i}",
            audience="adults",
            capacity=4,
            priceCents=9000,
            methods=["cash"],
            repeatWeekdays=flood_days,
            endDate=day(12),
            startTime="06:00",
        )
    await world.lesson(
        teacher,
        kind="private",
        title="Late private",
        audience="juniors",
        capacity=1,
        priceCents=1000,
        methods=["cash"],
        startDate=day(13),
        startTime="19:00",
    )
    _, dave_headers = await player("Dave Kim")
    everything = await search(api, dave_headers, matchLevel=False, forPlayerId="none")
    assert len(everything["sessions"]) == 50
    assert "Late private" not in [s["title"] for s in everything["sessions"]]
    assert [s["title"] for s in (await search(api, dave_headers, matchLevel=False, forPlayerId="none", what=["private"]))["sessions"]] == ["Late private"]
    assert [s["title"] for s in (await search(api, dave_headers, matchLevel=False, forPlayerId="none", maxPriceCents=1000))["sessions"]] == ["Late private"]
    assert [s["title"] for s in (await search(api, dave_headers, matchLevel=False, forPlayerId="none", times=["evening"]))["sessions"]] == ["Late private"]
    assert [s["title"] for s in (await search(api, dave_headers, matchLevel=False, forPlayerId="none", days=[target]))["sessions"]] == ["Late private"]
    assert [s["title"] for s in (await search(api, dave_headers, matchLevel=False, forPlayerId="none", audience="kids"))["sessions"]] == ["Late private"]
    assert (await search(api, dave_headers, matchLevel=False, forPlayerId="none", audience="adults", maxPriceCents=1000))["sessions"] == []


async def test_full_camp_waitlist_then_closed(api: httpx.AsyncClient, database: db.Db) -> None:
    _, teacher_headers = await coach("Alex Rivera")
    event_id = await make_camp(api, teacher_headers, "Tiny Camp", "adults", 10, capacity=1)
    detail = (await api.get(f"/v1/host/events/{event_id}", headers=teacher_headers)).json()
    maya, maya_headers = await player("Maya Chen")
    _, viewer_headers = await player("Viewer")
    [first] = (await search(api, viewer_headers))["sessions"]
    assert (first["title"], first["availability"], first["spotsLeft"]) == ("Tiny Camp", "open", 1)
    registered = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(maya_headers),
        json={"optionId": detail["options"][0]["id"], "playerId": maya["playerId"], "photoConsent": True},
    )
    assert registered.status_code in (200, 201), registered.text[:300]
    [full] = (await search(api, viewer_headers))["sessions"]
    assert (full["title"], full["availability"], full["spotsLeft"]) == ("Tiny Camp", "waitlist", 0)
    await db.db.query("UPDATE events SET signup_deadline = now() - interval '1 day' WHERE id = $1", [event_id])
    assert (await search(api, viewer_headers))["sessions"] == []
