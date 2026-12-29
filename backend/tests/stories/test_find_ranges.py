import re
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

import httpx
import pytest

from app.core import db
from tests import world
from tests.stories.conftest import keyed
from tests.stories.people import coach, make_camp, player
from tests.stories.test_find_fixture_clock import at as _at
from tests.stories.test_find_fixture_clock import fixture as _fixture

ZONE = "America/Los_Angeles"


def day(n: int) -> str:
    return (date.fromisoformat(world.today()) + timedelta(days=n)).isoformat()


def iso(moment: datetime) -> str:
    return moment.astimezone(ZoneInfo("UTC")).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def pin(monkeypatch: pytest.MonkeyPatch) -> datetime:
    moment = datetime.fromisoformat(f"{world.utc_stamp(world.today(), '12:00')}+00:00")
    _fixture(monkeypatch, iso(moment))
    return moment


def at(day_str: str, time: str) -> str:
    return _at(day_str, time)


async def search(api: httpx.AsyncClient, headers: dict | None, **params) -> dict:
    found = await api.get("/v1/search", headers=headers, params=params)
    assert found.status_code == 200, found.text[:300]
    return found.json()


async def range_coach(name: str = "Range Coach") -> tuple[dict, dict]:
    teacher, headers = await coach(name)
    await db.db.query("UPDATE providers SET timezone = $2 WHERE id = $1", [teacher["providerId"], ZONE])
    return teacher, headers


async def lesson_at(teacher: dict, title: str, starts_at: str, **changes) -> str:
    if changes.get("priceCents", 0) > 0 and "methods" not in changes:
        changes["methods"] = ["cash"]
    group = await world.lesson(teacher, title=title, startDate=world.in_days(10), **changes)
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [group["offering"]["id"]])
    await db.db.query("UPDATE sessions SET starts_at = $2, ends_at = $2::timestamptz + interval '1 hour' WHERE id = $1", [row["id"], starts_at])
    return row["id"]


async def camp_on(teacher: dict, title: str, start_day: str, end_day: str, days: list[str] | None = None, **changes) -> str:
    priced = any(o.get("priceCents", 0) > 0 for o in changes.get("options", [{"priceCents": 0}]))
    made = await world.camp(
        teacher,
        title=title,
        methods=["cash"] if priced else [],
        schedule={"startDate": world.in_days(10), "endDate": world.in_days(12), "startTime": "17:00", "endTime": "19:00"},
        **changes,
    )
    event_id = made["event"]["id"]
    await set_event_days(event_id, days or ([start_day] if start_day == end_day else [start_day, end_day]))
    return event_id


async def set_event_days(event_id: str, wanted: list[str], start: str = "17:00") -> None:
    rows = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY date", [event_id])
    kept = [row["id"] for row in rows[: len(wanted)]]
    for row in rows[len(wanted) :]:
        await db.db.query("DELETE FROM event_days WHERE id = $1", [row["id"]])
    await db.db.query("UPDATE event_options SET day_ids = $2 WHERE event_id = $1", [event_id, kept])
    for row, want in zip(rows[: len(wanted)], wanted, strict=True):
        await db.db.query(
            "UPDATE event_days SET date = $2::date, starts_at = $3, ends_at = $3::timestamptz + interval '2 hours' WHERE id = $1",
            [row["id"], want, at(want, start)],
        )


async def test_additive_ranges_on_occurrences(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    teacher, _ = await range_coach()
    series = await world.lesson(
        teacher,
        title="Weekly",
        startDate=world.in_days(2),
        endDate=world.in_days(16),
        startTime="17:00",
        priceCents=4000,
        methods=["cash"],
        repeat_weekdays=[world.api_weekday(world.in_days(2))],
    )
    [occ3] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1 OFFSET 2", [series["offering"]["id"]])
    await db.db.query("UPDATE sessions SET starts_at = $2, ends_at = $2::timestamptz + interval '1 hour' WHERE id = $1", [occ3["id"], at(day(15), "17:00")])
    lower = await lesson_at(teacher, "Lower date and upper minute", at(day(14), "17:01"), priceCents=5000)
    await lesson_at(teacher, "Too early", at(day(15), "16:59"), priceCents=4500)
    await lesson_at(teacher, "Too late", at(day(15), "17:02"), priceCents=4500)
    await lesson_at(teacher, "Too cheap", at(day(15), "17:00"), priceCents=3999)
    await lesson_at(teacher, "Too expensive", at(day(15), "17:00"), priceCents=5001)
    pin(monkeypatch)
    _, vera_headers = await player("Vera Viewer")
    params = {"dateFrom": day(14), "dateTo": day(15), "timeFromMinutes": 1020, "timeToMinutes": 1021, "minPriceCents": 4000, "maxPriceCents": 5000}
    result = await search(api, vera_headers, **params)
    assert [[s["sessionId"], s["amountCents"]] for s in result["sessions"]] == [[lower, 5000], [occ3["id"], 4000]]
    assert result["sessions"][1]["weekly"] is True
    assert result["sessions"][1]["timezone"] == ZONE
    assert result["sessions"][1]["startsAt"] == world.utc_stamp(day(15), "17:00") + ".000Z"
    assert [p["providerId"] for p in result["people"]] == [teacher["providerId"]]
    monday = world.api_weekday(day(15))
    assert [(await search(api, vera_headers, **{**params, "days": [monday], "times": ["evening"]}))["sessions"][0]["sessionId"]] == [occ3["id"]]
    assert (await search(api, vera_headers, **{**params, "times": ["afternoon"]}))["sessions"] == []
    [costly] = (await search(api, vera_headers, dateFrom=day(15), dateTo=day(15), timeFromMinutes=1020, timeToMinutes=1020, minPriceCents=5001))["sessions"]
    assert costly["title"] == "Too expensive"


async def test_bare_window_cutoffs_and_90_day_cap(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    teacher, _ = await range_coach()
    moment, minute = pin(monkeypatch), timedelta(minutes=1)
    [cap] = await database.query("SELECT $1::timestamptz + interval '14 days' AS near, $1::timestamptz + interval '90 days' AS far", [moment])
    await lesson_at(teacher, "Started today", iso(moment - minute))
    await lesson_at(teacher, "Exactly now", iso(moment))
    today = await lesson_at(teacher, "Later today", iso(moment + minute))
    before14 = await lesson_at(teacher, "Before day 14 cutoff", iso(cap["near"] - minute))
    at14 = await lesson_at(teacher, "At day 14 cutoff", iso(cap["near"]))
    last_minute = await lesson_at(teacher, "Last minute on dateTo", at(day(16), "23:59"))
    await lesson_at(teacher, "Next local day", at(day(17), "00:00"))
    before90 = await lesson_at(teacher, "Before cap", iso(cap["far"] - minute))
    await lesson_at(teacher, "At cap", iso(cap["far"]))
    await lesson_at(teacher, "After cap", iso(cap["far"] + minute))
    _, vera_headers = await player("Vera Viewer")

    async def ids(**params) -> list:
        return [s["sessionId"] for s in (await search(api, vera_headers, **params))["sessions"]]

    assert await ids() == [today, before14]
    assert await ids(timeFromMinutes=0, timeToMinutes=1439) == [today, before14]
    assert await ids(dateFrom=day(0), dateTo=day(0)) == [today]
    assert await ids(dateFrom=day(14), dateTo=day(16)) == [before14, at14, last_minute]
    assert await ids(dateFrom=day(89), dateTo=day(92)) == [before90]


async def test_camp_and_tournament_ranges(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    teacher, _ = await range_coach()
    camp = await camp_on(
        teacher,
        "Split-week camp",
        day(15),
        day(17),
        days=[day(15), day(17)],
        options=[{"label": "Base", "priceCents": 4000}, {"label": "Plus", "priceCents": 7500}],
    )
    await db.db.query(
        "UPDATE event_days SET starts_at = $3, ends_at = $3::timestamptz + interval '2 hours' WHERE event_id = $1 AND date = $2",
        [camp, day(17), at(day(17), "18:30")],
    )
    match = await camp_on(
        teacher,
        "Local tournament",
        day(17),
        day(17),
        kind="match",
        options=[{"label": "Open singles", "priceCents": 5000, "capacity": 8, "division": {"format": "singles", "gender": "open"}}],
    )
    pin(monkeypatch)
    _, vera_headers = await player("Vera Viewer")
    params = {"dateFrom": day(17), "dateTo": day(17), "timeFromMinutes": 1020, "timeToMinutes": 1020, "minPriceCents": 4000, "maxPriceCents": 5000}
    result = await search(api, vera_headers, **params)
    assert [[s["eventId"], s["kind"], s["amountCents"], s["amountIsFrom"]] for s in result["sessions"]] == [
        [camp, "camp", 4000, True],
        [match, "tournament", 5000, True],
    ]
    assert result["sessions"][0]["dayCount"] == 2
    assert result["sessions"][0]["startsAt"] == world.utc_stamp(day(15), "17:00") + ".000Z"
    assert result["sessions"][0]["timezone"] == ZONE
    assert (await search(api, vera_headers, what=["camp"], dateFrom=day(16), dateTo=day(16)))["sessions"] == []
    assert (await search(api, vera_headers, what=["camp"], dateFrom=day(17), dateTo=day(17), timeFromMinutes=1110, timeToMinutes=1110))["sessions"] == []
    assert (await search(api, vera_headers, what=["camp"], dateFrom=day(17), dateTo=day(17), minPriceCents=4001))["sessions"] == []
    camp_day = world.api_weekday(day(15))
    assert [(await search(api, vera_headers, what=["camp"], **params, days=[camp_day], times=["evening"]))["sessions"][0]["eventId"]] == [camp]
    assert (await search(api, vera_headers, what=["camp"], **params, days=[(camp_day + 1) % 7]))["sessions"] == []
    await db.db.query("UPDATE event_days SET status = 'cancelled' WHERE event_id = $1 AND date = $2", [camp, day(17)])
    assert (await search(api, vera_headers, what=["camp"], dateFrom=day(17), dateTo=day(17)))["sessions"] == []


async def test_viewer_audience_rules_hold_with_ranges(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    teacher, teacher_headers = await range_coach()
    blocked, _ = await range_coach("Blocked Coach")
    parent, parent_headers = await player("Guardian")
    other, _ = await player("Other Adult")
    kid = await api.post(
        "/v1/players",
        headers=keyed(parent_headers),
        json={"displayName": "Junior", "birthDate": "2016-08-01", "guardianConsent": True, "level": {"tier": "green_ball"}},
    )
    assert kid.status_code == 201, kid.text[:300]
    [junior] = await db.db.query("SELECT id FROM players WHERE guardian_user_id = $1", [parent["userId"]])
    invite = (await api.get("/v1/coach/invite-page", headers=teacher_headers)).json()["inviteUrl"]

    code = re.search(r"invite=([0-9a-f]+)", invite).group(1)
    joined = await api.post("/v1/me/coaches", headers=keyed(parent_headers), json={"code": code, "playerId": junior["id"]})
    assert joined.status_code in (200, 201), joined.text[:300]
    moment = at(day(3), "17:00")
    kids = await lesson_at(teacher, "Kids", moment, audience="juniors", levelTiers=["green_ball"])
    adult = await lesson_at(teacher, "Adult", moment)
    advanced = await lesson_at(teacher, "Advanced", moment, startTime="19:00", levelTiers=["advanced"])
    hidden = await lesson_at(blocked, "Hidden from guardian", moment)
    hidden_event = await camp_on(blocked, "Hidden camp", day(3), day(3))
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [blocked["userId"], parent["userId"]])
    pin(monkeypatch)
    ranged = {"dateFrom": day(3), "dateTo": day(3), "timeFromMinutes": 1020, "timeToMinutes": 1020, "minPriceCents": 0}
    for filters in [{}, ranged]:
        managed = await search(api, parent_headers, forPlayerId=junior["id"], **filters)
        assert managed["level"] == {"forName": "Junior", "text": "Green ball"}
        assert [p["providerId"] for p in managed["yourCoaches"]] == [teacher["providerId"]]
        assert [s["sessionId"] for s in managed["sessions"]] == [kids]
        assert (await search(api, parent_headers, forPlayerId=junior["id"], audience="adults", matchLevel=False, **filters))["sessions"] == []
        assert [s["sessionId"] for s in (await search(api, parent_headers, **filters))["sessions"]] == [adult]
        relaxed = await search(api, parent_headers, matchLevel=False, **filters)
        assert sorted(s["title"] for s in relaxed["sessions"]) == ["Adult", "Advanced"]
        [needs] = [s for s in relaxed["sessions"] if s["sessionId"] == advanced]
        assert needs["needsOk"] == "Range will need to OK it"
        assert (await search(api, parent_headers, forPlayerId="none", **filters))["level"] is None
        refused = await api.get("/v1/search", headers=keyed((await player("Other Adult"))[1]), params={"forPlayerId": junior["id"], **filters})
        assert refused.status_code == 403, refused.text[:200]
        guest = await search(api, None, forPlayerId=junior["id"], **filters)
        assert guest["level"] is None and guest["yourCoaches"] == []
        assert hidden in [s.get("sessionId") for s in guest["sessions"]]
        assert hidden_event in [s.get("eventId") for s in guest["sessions"]]
    assert other["userId"] is not None and kids is not None and adult is not None


async def test_ranked_camps_beyond_thirty(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    teacher, _ = await range_coach()
    prices = [1000] * 31 + [4900, 4900] + [1000] * 89 + [4900]
    ids: list[str] = []
    for n, cents in enumerate(prices, start=1):
        made = await world.camp(teacher, title=f"Ranked {n:03d}", methods=["cash"], options=[{"label": "Whole camp", "priceCents": cents}])
        event_id = made["event"]["id"]
        ids.append(event_id)
        minutes = 32 if n == 33 else n
        await set_event_days(event_id, [day(3)], f"{10 + minutes // 60}:{minutes % 60:02d}")
    pin(monkeypatch)
    _, vera_headers = await player("Vera Viewer")
    cheap = await search(api, vera_headers, what=["camp"], minPriceCents=4900)
    assert sorted(s["eventId"] for s in cheap["sessions"]) == sorted([ids[31], ids[32]])
    assert all(s["amountCents"] == 4900 for s in cheap["sessions"])
    assert cheap["sessions"][0]["startsAt"] == cheap["sessions"][1]["startsAt"]
    dense = await search(api, vera_headers, what=["camp"], minPriceCents=1)
    assert [s["eventId"] for s in dense["sessions"]] == ids[:30]
    legacy = await search(api, vera_headers, what=["camp"])
    assert len(legacy["sessions"]) == 30
    events = await api.get("/v1/events", headers=vera_headers, params={"kind": "camp"})
    assert events.status_code == 200, events.text[:300]
    assert [e["id"] for e in events.json()["items"]] == ids[:30]


async def test_dynamic_from_price(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    teacher, _ = await range_coach()
    signup, _ = await player("Signup Player")
    event_id = await camp_on(
        teacher,
        "Dynamic from price",
        day(3),
        day(4),
        options=[
            {"label": "Limited", "priceCents": 1000, "capacity": 1},
            {"label": "Standard", "priceCents": 9000, "earlyPriceCents": 8000, "earlyUntil": day(0)},
        ],
    )
    [limited] = await db.db.query("SELECT id, price_cents FROM event_options WHERE event_id = $1 AND label = 'Limited'", [event_id])
    await db.db.query(
        "INSERT INTO event_registrations (id, event_id, option_id, provider_id, player_id, player_name, booked_by_user_id,"
        " status, pay_method, price_cents, payment_status, photo_consent)"
        " VALUES ('erg_range_full', $1, $2, $3, $4, 'Signup Player', $5, 'confirmed', 'cash', $6, 'none', false)",
        [event_id, limited["id"], teacher["providerId"], signup["playerId"], signup["userId"], limited["price_cents"]],
    )
    period = pin(monkeypatch)
    _, vera_headers = await player("Vera Viewer")

    async def check(cents: int) -> None:
        priced = await search(api, vera_headers, what=["camp"], minPriceCents=cents, maxPriceCents=cents)
        assert [[s["eventId"], s["amountCents"]] for s in priced["sessions"]] == [[event_id, cents]]
        assert (await search(api, vera_headers, what=["camp"], minPriceCents=cents + 1))["sessions"] == []
        assert (await search(api, vera_headers, what=["camp"], maxPriceCents=cents - 1))["sessions"] == []

    await check(8000)
    _fixture(monkeypatch, iso(period + timedelta(days=1)))
    await check(9000)
    _fixture(monkeypatch, iso(period))
    await db.db.query("UPDATE event_days SET status = 'cancelled' WHERE event_id = $1 AND date = $2", [event_id, day(4)])
    await check(4000)
    await db.db.query("UPDATE event_registrations SET status = 'withdrawn' WHERE id = 'erg_range_full'")
    await check(500)


async def test_price_filtered_event_audience(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    teacher, teacher_headers = await range_coach()
    blocked, _ = await range_coach("Other Coach")
    parent, parent_headers = await player("Range Guardian")
    kid = await api.post(
        "/v1/players",
        headers=keyed(parent_headers),
        json={
            "displayName": "Range Junior",
            "birthDate": f"{int(day(3)[:4]) - 10}-08-01",
            "guardianConsent": True,
            "level": {"tier": "green_ball"},
        },
    )
    assert kid.status_code == 201, kid.text[:300]
    [child] = await db.db.query("SELECT id FROM players WHERE guardian_user_id = $1", [parent["userId"]])
    options = [{"label": "Whole camp", "priceCents": 1000}]
    youth = await camp_on(teacher, "Eligible camp", day(3), day(3), audience="juniors", ageMax=10, options=options)
    adult = await camp_on(teacher, "Adult camp", day(3), day(3), audience="adults", options=options)
    hidden = await camp_on(blocked, "Blocked host camp", day(3), day(3), audience="adults", options=options)
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [blocked["userId"], parent["userId"]])
    pin(monkeypatch)
    params = {"what": ["camp"], "minPriceCents": 1000, "maxPriceCents": 1000}
    assert [(await search(api, parent_headers, audience="kids", forPlayerId=child["id"], **params))["sessions"][0]["eventId"]] == [youth]
    assert [(await search(api, parent_headers, **params))["sessions"][0]["eventId"]] == [adult]
    assert [(await search(api, teacher_headers, **params))["sessions"][0]["eventId"]] == [hidden]


@pytest.mark.parametrize(
    "params",
    [
        {"dateTo": day(3)},
        {"dateFrom": day(4), "dateTo": day(3)},
        {"dateFrom": day(0), "dateTo": day(91)},
        {"dateFrom": "2026-02-30", "dateTo": day(3)},
        {"dateFrom": "0000-01-01", "dateTo": "0000-01-02"},
        {"timeFromMinutes": 0},
        {"timeFromMinutes": 720, "timeToMinutes": 719},
        {"timeFromMinutes": -1, "timeToMinutes": 0},
        {"timeFromMinutes": 0, "timeToMinutes": 1440},
        {"minPriceCents": -1},
        {"minPriceCents": 5001, "maxPriceCents": 5000},
    ],
)
async def test_invalid_bounds_refused(api: httpx.AsyncClient, database: db.Db, params: dict) -> None:
    refused = await api.get("/v1/search", params=params)
    assert refused.status_code == 422, refused.text[:300]
    assert "invalid_input" in refused.text


async def test_full_started_camp_with_open_deadline_is_not_shown(api: httpx.AsyncClient, database: db.Db) -> None:

    _, teacher_headers = await coach("Started Coach")
    created = await make_camp(api, keyed(teacher_headers), ["cash"], title="Started Camp", capacity=1, audience="all")
    event_id = created["event_id"]
    maya, maya_headers = await player("Maya Started")
    await world.registered(maya, {"event": {"id": event_id}, "options": created["options"]})
    [first] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at LIMIT 1", [event_id])
    await db.db.query(
        "UPDATE event_days SET starts_at = starts_at - INTERVAL '3 days', ends_at = ends_at - INTERVAL '3 days', date = date - 3 WHERE id = $1",
        [first["id"]],
    )
    found = await api.get("/v1/search", headers=maya_headers, params={"what": "camp"})
    assert found.status_code == 200, found.text[:300]
    assert all(s.get("eventId") != event_id for s in found.json()["sessions"])
