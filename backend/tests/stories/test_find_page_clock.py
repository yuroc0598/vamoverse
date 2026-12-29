import re

import httpx
import pytest

from app.core import db, settings
from tests import world
from tests.stories.conftest import base_env, keyed
from tests.stories.people import coach, player
from tests.stories.test_find_fixture_clock import fixture as _fixture
from tests.stories.test_find_fixture_clock import restore_env

FIXTURE_NOW = "2026-12-01T00:25:00.000Z"


async def page_coach(name: str = "Page Coach") -> tuple[dict, dict]:
    teacher, headers = await coach(name)
    await db.db.query("UPDATE providers SET timezone = $2 WHERE id = $1", [teacher["providerId"], "America/Los_Angeles"])
    await db.db.query("UPDATE providers SET listed = true WHERE id = $1", [teacher["providerId"]])
    return teacher, headers


async def session_on(teacher: dict, title: str, starts_at: str, **changes) -> str:
    group = await world.lesson(teacher, title=title, startDate=world.in_days(10), **changes)
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [group["offering"]["id"]])
    await db.db.query("UPDATE sessions SET starts_at = $2, ends_at = $2::timestamptz + interval '1 hour' WHERE id = $1", [row["id"], starts_at])
    return row["id"]


async def series_on(teacher: dict, title: str, first_at: str, **changes) -> str:
    day = world.in_days(2)
    start = day
    series = await world.lesson(
        teacher,
        title=title,
        startDate=start,
        endDate=world.in_days(16),
        startTime="18:00",
        methods=["cash"],
        repeat_weekdays=[world.api_weekday(start)],
        **changes,
    )
    [first] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [series["offering"]["id"]])
    await db.db.query("UPDATE sessions SET starts_at = $2, ends_at = $2::timestamptz + interval '1 hour' WHERE id = $1", [first["id"], first_at])
    return series["offering"]["id"]


async def page(api: httpx.AsyncClient, slug: str, headers: dict | None) -> dict:
    found = await api.get(f"/v1/coaches/{slug}", headers=headers)
    assert found.status_code == 200, found.text[:300]
    return found.json()


async def test_page_bookability_at_fixture_instant(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    teacher, teacher_headers = await page_coach()
    await session_on(teacher, "Dec 7 morning", "2026-12-07T18:00:00.000Z", priceCents=4000, methods=["cash"])
    await session_on(teacher, "Dec 9 morning", "2026-12-09T18:00:00.000Z", priceCents=4000, methods=["cash"])
    await session_on(teacher, "Dec 13 evening", "2026-12-14T02:00:00.000Z", priceCents=4000, methods=["cash"])
    await series_on(teacher, "Weekly group", "2026-12-02T18:00:00.000Z", priceCents=4000)
    [slug] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    _fixture(monkeypatch, FIXTURE_NOW)
    fan, fan_headers = await player("Page Fan")
    shown = await page(api, slug["slug"], fan_headers)
    days = {d["date"]: d for d in shown["openTimes"]}
    assert "2026-12-07" in days and "2026-12-09" in days and "2026-12-13" in days
    assert any(s["spotsLeft"] > 0 for s in days["2026-12-07"]["slots"])
    assert len(shown["groups"]) > 0
    assert all(g["nextSessionId"] is not None for g in shown["groups"])
    newcomer, newcomer_headers = await player("Rookie Player")
    invite = (await api.get("/v1/coach/invite-page", headers=teacher_headers)).json()["inviteUrl"]
    joined = await api.post("/v1/me/coaches", headers=keyed(newcomer_headers), json={"code": re.search(r"invite=([0-9a-f]+)", invite).group(1)})
    assert joined.status_code in (200, 201), joined.text[:300]
    seat = next(s for s in days["2026-12-07"]["slots"] if s["spotsLeft"] > 0)
    booked = await api.post("/v1/bookings", headers=keyed(newcomer_headers), json={"sessionId": seat["sessionId"], "method": "cash"})
    assert booked.status_code == 201, booked.text[:300]
    assert booked.json()["booking"]["status"] in ("confirmed", "held")
    assert fan["userId"] is not None and newcomer["userId"] is not None


async def test_page_answers_by_wall_clock_without_fixture(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    teacher, _ = await page_coach("Wall Coach")
    await session_on(teacher, "Soon", "2026-12-07T18:00:00.000Z", priceCents=4000, methods=["cash"])
    [slug] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    _, fan_headers = await player("Page Fan")
    wall = await page(api, slug["slug"], fan_headers)
    assert all(d["date"] >= world.today() for d in wall["openTimes"])
    _fixture(monkeypatch, FIXTURE_NOW)
    env = dict(base_env())
    env["NODE_ENV"] = "production"
    settings.override(env)
    try:
        prod = await page(api, slug["slug"], fan_headers)
        assert [d["date"] for d in prod["openTimes"]] == [d["date"] for d in wall["openTimes"]]
    finally:
        restore_env()


async def test_semi_rate_labeled_group_up_to_four(api: httpx.AsyncClient) -> None:
    teacher, _ = await page_coach("Rate Coach")
    await db.db.query(
        "UPDATE providers SET rate_private_cents = 9000, rate_semi_private_cents = 6000, rate_group_cents = 4000 WHERE id = $1", [teacher["providerId"]]
    )
    [slug] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    shown = await page(api, slug["slug"], None)
    assert {"label": "Group, up to 4 players", "priceText": "$60", "durationMinutes": None} in shown["prices"]
