import itertools
import re
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import httpx
import pytest

from app.core import db, settings
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import base_env, keyed
from tests.stories.people import coach, player
from tests.stories.people import teacher as load_teacher

LA = "America/Los_Angeles"
FIXTURE_NOW = "2026-12-01T00:25:00.000Z"


def at(day: str, time: str) -> str:
    local = datetime.fromisoformat(f"{day}T{time}:00").replace(tzinfo=ZoneInfo(LA))
    return local.astimezone(ZoneInfo("UTC")).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def fixture(monkeypatch: pytest.MonkeyPatch, value: str = FIXTURE_NOW) -> None:
    monkeypatch.setenv("VAMO_FIXTURE_BUSINESS_NOW", value)


def prod_env(value: str | None = FIXTURE_NOW) -> None:
    env = dict(base_env())
    env["NODE_ENV"] = "production"
    if value is None:
        env.pop("VAMO_FIXTURE_BUSINESS_NOW", None)
    else:
        env["VAMO_FIXTURE_BUSINESS_NOW"] = value
    settings.override(env)


def restore_env() -> None:
    settings.override(base_env())


async def search(api: httpx.AsyncClient, headers: dict | None, **params) -> dict:
    found = await api.get("/v1/search", headers=headers, params=params)
    assert found.status_code == 200, found.text[:300]
    return found.json()


def titles(out: dict) -> list[str]:
    return [s["title"] for s in out["sessions"]]


def ascending(out: dict) -> bool:
    times = [s["startsAt"] for s in out["sessions"]]
    return all(b is None or (a is not None and a <= b) for a, b in itertools.pairwise(times))


async def clock_coach(api: httpx.AsyncClient, name: str = "Clock Coach") -> tuple[dict, dict]:
    teacher, headers = await coach(name)
    await db.db.query("UPDATE providers SET timezone = $2 WHERE id = $1", [teacher["providerId"], LA])
    return teacher, headers


async def lesson_at(api: httpx.AsyncClient, teacher: dict, title: str, starts_at: str, **changes) -> str:
    group = await world.lesson(teacher, title=title, startDate=world.in_days(10), **changes)
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [group["offering"]["id"]])
    await db.db.query("UPDATE sessions SET starts_at = $2, ends_at = $2::timestamptz + interval '1 hour' WHERE id = $1", [row["id"], starts_at])
    return row["id"]


async def camp_at(
    api: httpx.AsyncClient,
    teacher_headers: dict,
    title: str,
    day: str,
    price: int = 9000,
    early: tuple[int, str] | None = None,
    deadline: str | None = None,
) -> str:
    start = world.in_days(30)
    option: dict = {"label": "Whole camp", "priceCents": price}
    if early is not None:
        option["earlyPriceCents"] = early[0]
        option["earlyUntil"] = early[1]
    created = await api.post(
        "/v1/host/events",
        headers=keyed(teacher_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": title,
            "audience": "adults",
            "methods": ["cash"],
            "capacity": 15,
            "schedule": {"startDate": start, "endDate": start, "startTime": "10:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "options": [option],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(teacher_headers), json={})
    assert published.status_code in (200, 201), published.text[:300]
    await db.db.query(
        "UPDATE event_days SET date = $2::date, starts_at = $3, ends_at = $3::timestamptz + interval '2 hours' WHERE event_id = $1",
        [event_id, day, at(day, "10:00")],
    )
    if deadline is not None:
        await db.db.query("UPDATE events SET signup_deadline = $2 WHERE id = $1", [event_id, deadline])
    return event_id


async def clock_world(api: httpx.AsyncClient) -> dict:
    teacher, teacher_headers = await clock_coach(api)
    ids = {
        "past": await lesson_at(api, teacher, "Nov 30 morning", at("2026-11-30", "10:00")),
        "nov30": await lesson_at(api, teacher, "Nov 30 evening", at("2026-11-30", "17:00")),
        "dec3": await lesson_at(api, teacher, "Dec 3 clinic", at("2026-12-03", "10:00")),
        "dec7": await lesson_at(api, teacher, "Dec 7 clinic", at("2026-12-07", "10:00")),
        "edgeIn": await lesson_at(api, teacher, "Edge inside", "2026-12-15T00:24:00.000Z"),
        "edgeOut": await lesson_at(api, teacher, "Edge outside", "2026-12-15T00:26:00.000Z"),
        "real": await lesson_at(api, teacher, "Dec 18 clinic", at("2026-12-18", "10:00")),
    }
    camps = {
        "early": await camp_at(api, teacher_headers, "Early bird camp", "2026-12-20", early=(5000, "2026-12-01")),
        "deadline": await camp_at(api, teacher_headers, "Deadline camp", "2026-12-20", deadline="2026-12-05T20:00:00.000Z"),
        "started": await camp_at(api, teacher_headers, "Dec 3 camp", "2026-12-03"),
        "plain": await camp_at(api, teacher_headers, "Plain camp", "2026-12-21"),
    }
    return {"teacher": teacher, "teacher_headers": teacher_headers, "ids": ids, "camps": camps}


async def test_business_window_nov30_to_dec7(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    w = await clock_world(api)
    fixture(monkeypatch)
    _, vera_headers = await player("Vera Viewer")
    out = await search(api, vera_headers)
    assert sorted(titles(out)) == [
        "Deadline camp",
        "Dec 3 camp",
        "Dec 3 clinic",
        "Dec 7 clinic",
        "Early bird camp",
        "Edge inside",
        "Nov 30 evening",
        "Plain camp",
    ]
    assert ascending(out)
    [nov30] = [s for s in out["sessions"] if s["target"]["id"] == w["ids"]["nov30"]]
    assert nov30["startsAt"] == at("2026-11-30", "17:00")
    assert "Nov 30 morning" not in titles(out)
    assert "Edge outside" not in titles(out)
    assert "Dec 18 clinic" not in titles(out)
    assert len(out["people"]) == 1
    assert out["people"][0]["nextOpenAt"] == at("2026-11-30", "17:00")


async def test_wall_clock_without_fixture(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await clock_coach(api)
    past = await lesson_at(api, teacher, "Past", "2020-01-01T10:00:00.000Z")
    inside = await lesson_at(api, teacher, "Inside", (world.now_utc() + timedelta(days=13)).strftime("%Y-%m-%dT%H:%M:00.000Z"))
    outside = await lesson_at(api, teacher, "Outside", (world.now_utc() + timedelta(days=15)).strftime("%Y-%m-%dT%H:%M:00.000Z"))
    _, vera_headers = await player("Vera Viewer")
    out = await search(api, vera_headers)
    assert "Past" not in titles(out)
    assert "Inside" in titles(out)
    assert "Outside" not in titles(out)
    assert ascending(out)
    assert past is not None and inside is not None and outside is not None


async def test_ranged_path_reaches_past_business_window(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    await clock_world(api)
    fixture(monkeypatch)
    _, vera_headers = await player("Vera Viewer")
    bare = titles(await search(api, vera_headers, what=["group"]))
    assert "Edge outside" not in bare and "Dec 18 clinic" not in bare
    ranged = titles(await search(api, vera_headers, what=["group"], dateFrom="2026-11-30", dateTo="2026-12-31"))
    assert ranged == ["Nov 30 evening", "Dec 3 clinic", "Dec 7 clinic", "Edge inside", "Edge outside", "Dec 18 clinic"]
    assert "Nov 30 morning" not in ranged


async def test_camp_prices_by_business_date(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    w = await clock_world(api)
    fixture(monkeypatch)
    _, vera_headers = await player("Vera Viewer")
    out = await search(api, vera_headers, what=["camp"])
    by_id = {s["target"]["id"]: s for s in out["sessions"]}
    assert by_id[w["camps"]["early"]]["amountCents"] == 5000
    assert by_id[w["camps"]["early"]]["amountIsFrom"] is True
    assert by_id[w["camps"]["early"]]["priceText"] == "from $50"
    assert w["camps"]["deadline"] in by_id and w["camps"]["started"] in by_id
    assert by_id[w["camps"]["plain"]]["amountCents"] == 9000
    cheap = await search(api, vera_headers, what=["camp"], maxPriceCents=6000)
    assert [s["target"]["id"] for s in cheap["sessions"]] == [w["camps"]["early"]]
    dear = await search(api, vera_headers, what=["camp"], minPriceCents=8000)
    assert sorted(s["target"]["id"] for s in dear["sessions"]) == sorted([w["camps"]["deadline"], w["camps"]["started"], w["camps"]["plain"]])


async def test_camps_use_real_date_without_fixture(api: httpx.AsyncClient, database: db.Db) -> None:
    _, teacher_headers = await clock_coach(api)
    early = await camp_at(api, teacher_headers, "Early camp", world.in_days(10), early=(5000, world.in_days(-2)))
    past = (world.now_utc() - timedelta(days=1)).strftime("%Y-%m-%dT%H:%M:00.000Z")
    deadline = await camp_at(api, teacher_headers, "Deadline camp", world.in_days(10), deadline=past)
    started = await camp_at(api, teacher_headers, "Started camp", world.in_days(-2))
    plain = await camp_at(api, teacher_headers, "Plain camp", world.in_days(10))
    _, vera_headers = await player("Vera Viewer")
    out = await search(api, vera_headers, what=["camp"])
    by_id = {s["target"]["id"]: s for s in out["sessions"]}
    assert by_id[early]["amountCents"] == 9000
    assert deadline not in by_id
    assert started not in by_id
    assert plain in by_id


async def test_production_ignores_business_clock(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    await clock_world(api)
    _, vera_headers = await player("Vera Viewer")
    wall = sorted(titles(await search(api, vera_headers)))
    fixture(monkeypatch)
    assert sorted(titles(await search(api, vera_headers))) != wall
    assert "Nov 30 evening" in titles(await search(api, vera_headers))
    prod_env()
    try:
        plain = await search(api, vera_headers)
        assert sorted(titles(plain)) == wall
        assert "Nov 30 evening" not in titles(plain)
        assert ascending(plain)
    finally:
        restore_env()


async def test_production_ignores_malformed_clock(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    await clock_world(api)
    fixture(monkeypatch, "2026-12-01")
    prod_env("2026-12-01")
    try:
        _, vera_headers = await player("Vera Viewer")
        out = await search(api, vera_headers)
        assert "Nov 30 evening" not in titles(out)
    finally:
        restore_env()


async def test_find_events_keeps_real_clock(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    _, teacher_headers = await clock_coach(api)
    early = await camp_at(api, teacher_headers, "Early camp", world.in_days(10), early=(5000, world.in_days(5)))
    plain = await camp_at(api, teacher_headers, "Plain camp", world.in_days(10))
    fixture(monkeypatch, (world.now_utc() + timedelta(days=30)).strftime("%Y-%m-%dT%H:%M:00.000Z"))
    _, vera_headers = await player("Vera Viewer")
    assert (await search(api, vera_headers, what=["camp"]))["sessions"] == []
    events = await api.get("/v1/events", headers=vera_headers, params={"kind": "camp"})
    assert events.status_code == 200, events.text[:300]
    by_id = {e["id"]: e for e in events.json()["items"]}
    assert early in by_id and plain in by_id
    assert by_id[early]["priceFromCents"] == 5000


async def test_business_clock_needs_self_play_guard(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    await clock_world(api)
    _, vera_headers = await player("Vera Viewer")
    env = dict(base_env())
    env["VAMO_FIXTURE_OPT_IN"] = ""
    settings.override(env)
    try:
        fixture(monkeypatch)
        refused = await api.get("/v1/search", headers=vera_headers)
        assert refused.status_code == 500, refused.text[:200]
        fixture(monkeypatch, "2026-12-01")
        refused = await api.get("/v1/search", headers=vera_headers)
        assert refused.status_code == 500, refused.text[:200]
        assert await db.db.query("SELECT 1 FROM notifications") == []
        fixture(monkeypatch)
    finally:
        restore_env()
    assert (await api.get("/v1/search", headers=vera_headers)).status_code == 200


async def test_full_camp_waitlist_by_business_clock(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    teacher, teacher_headers = await clock_coach(api, "Full Camp Coach")
    deadline = (world.now_utc() + timedelta(days=2)).strftime("%Y-%m-%dT%H:%M:00.000Z")
    event_id = await camp_at(api, teacher_headers, "Full waitlist camp", world.in_days(10), deadline=deadline)
    await db.db.query("UPDATE event_options SET capacity = 1 WHERE event_id = $1", [event_id])
    holder, holder_headers = await player("Seat Holder")
    detail = (await api.get(f"/v1/host/events/{event_id}", headers=teacher_headers)).json()
    registered = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(holder_headers),
        json={"optionId": detail["options"][0]["id"], "playerId": holder["playerId"], "photoConsent": True, "method": "cash"},
    )
    assert registered.status_code == 201, registered.text[:300]
    _, vera_headers = await player("Vera Viewer")
    [shown] = [s for s in (await search(api, vera_headers, what=["camp"]))["sessions"] if s["target"]["id"] == event_id]
    assert shown["availability"] == "waitlist" and shown["spotsLeft"] == 0
    fixture(monkeypatch, (world.now_utc() + timedelta(days=3)).strftime("%Y-%m-%dT%H:%M:00.000Z"))
    assert event_id not in [s["target"]["id"] for s in (await search(api, vera_headers, what=["camp"]))["sessions"]]
    assert teacher["providerId"] is not None


async def test_camp_only_coach_candidate_in_business_time(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    teacher, teacher_headers = await clock_coach(api, "Camp Only Coach")
    await db.db.query("UPDATE providers SET listed = true WHERE id = $1", [teacher["providerId"]])
    await camp_at(api, teacher_headers, "Dec 3 only camp", "2026-12-03")
    _, vera_headers = await player("Vera Viewer")
    assert (await search(api, vera_headers))["people"] == []
    fixture(monkeypatch)
    out = await search(api, vera_headers)
    assert [p["name"] for p in out["people"]] == ["Camp Only Coach"]
    assert titles(out) == ["Dec 3 only camp"]


async def test_lone_coach_in_business_window(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    teacher, _ = await clock_coach(api, "Lone Coach")
    await db.db.query("UPDATE providers SET listed = true WHERE id = $1", [teacher["providerId"]])
    await lesson_at(api, teacher, "Dec 3 only", at("2026-12-03", "10:00"))
    _, vera_headers = await player("Vera Viewer")
    assert (await search(api, vera_headers))["people"] == []
    fixture(monkeypatch)
    out = await search(api, vera_headers)
    assert titles(out) == ["Dec 3 only"]
    assert [p["name"] for p in out["people"]] == ["Lone Coach"]
    assert out["people"][0]["nextOpenAt"] == at("2026-12-03", "10:00")


async def test_viewer_scope_under_business_clock(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    w = await clock_world(api)
    fixture(monkeypatch)
    vera, vera_headers = await player("Vera Viewer")
    eve, eve_headers = await player("Eve Blocked")
    guest = titles(await search(api, None))
    assert titles(await search(api, vera_headers)) == guest
    await db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [w["teacher"]["providerId"], eve["userId"]])
    assert titles(await search(api, eve_headers)) == []
    dave, dave_headers = await player("Dave Parent")
    kid = await api.post(
        "/v1/players",
        headers=keyed(dave_headers),
        json={"displayName": "Leo Kim", "birthDate": "2014-03-03", "guardianConsent": True, "level": {"tier": "green_ball"}},
    )
    assert kid.status_code == 201, kid.text[:300]
    [leo] = await db.db.query("SELECT id FROM players WHERE guardian_user_id = $1", [dave["userId"]])
    assert (await search(api, dave_headers, forPlayerId=leo["id"]))["level"] == {"forName": "Leo Kim", "text": "Green ball"}
    refused = await api.get("/v1/search", headers=vera_headers, params={"forPlayerId": leo["id"]})
    assert refused.status_code == 403, refused.text[:200]
    assert vera["userId"] is not None and eve["userId"] is not None


async def test_juniors_scope_under_business_clock(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    teacher, _ = await clock_coach(api, "Junior Coach")
    await lesson_at(api, teacher, "Adults evening", at("2026-12-03", "17:00"), audience="adults")
    await lesson_at(api, teacher, "Juniors evening", at("2026-12-03", "16:00"), audience="juniors")
    fixture(monkeypatch)
    dave, dave_headers = await player("Dave Parent")
    code = await _invite_code(api, teacher)
    joined = await api.post("/v1/me/coaches", headers=keyed(dave_headers), json={"code": code})
    assert joined.status_code in (200, 201), joined.text[:300]
    kid = await api.post(
        "/v1/players",
        headers=keyed(dave_headers),
        json={"displayName": "Leo Kim", "birthDate": "2014-03-03", "guardianConsent": True, "level": {"tier": "green_ball"}},
    )
    assert kid.status_code == 201, kid.text[:300]
    [leo] = await db.db.query("SELECT id FROM players WHERE guardian_user_id = $1", [dave["userId"]])
    found = titles(await search(api, dave_headers, forPlayerId=leo["id"], audience="kids"))
    assert "Juniors evening" in found
    assert "Adults evening" not in found


async def _invite_code(api: httpx.AsyncClient, teacher: dict) -> str:

    headers = await _headers_for(api, teacher["userId"])
    page = (await api.get("/v1/coach/invite-page", headers=headers)).json()["inviteUrl"]
    return re.search(r"invite=([0-9a-f]+)", page).group(1)


async def _headers_for(api: httpx.AsyncClient, user_id: str) -> dict:

    return await on_the_phone(await load_teacher("Junior Coach"))
