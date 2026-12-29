import asyncio

import httpx

from app.api.web_session import web_cookie_name
from app.core import db
from app.domains.accounts.service.sessions import create_session
from tests import world
from tests.api.people import on_the_phone, on_the_website, on_this_page, refusal

HOURS = [{"weekday": 1, "startTime": "09:00", "endTime": "12:00"}, {"weekday": 3, "startTime": "13:00", "endTime": "17:00"}]


async def _coach(api: httpx.AsyncClient) -> dict:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET private_minutes = 60, timezone = 'America/Los_Angeles' WHERE id = $1", [coach["providerId"]])
    phone = await on_the_phone(coach)
    saved = await api.put("/v1/coach/hours", headers=phone, json={"hours": HOURS, "gapMinutes": 0})
    assert saved.status_code == 200, saved.text[:200]
    return {"coach": coach, "phone": phone}


async def _read(api: httpx.AsyncClient, phone: dict, day: str, to: str | None = None) -> dict:
    read = await api.get("/v1/coach/availability", headers=phone, params={"from": day, "to": to or day})
    assert read.status_code == 200, read.text[:200]
    return read.json()


async def _gap(api: httpx.AsyncClient, phone: dict, minutes: int, revision: int, tag: str, **over) -> httpx.Response:
    return await api.put("/v1/coach/lesson-gap", headers={**phone, "Idempotency-Key": f"gap-{tag}"}, json={"gapMinutes": minutes, "revision": revision, **over})


async def _state(coach_id: str) -> dict:
    provider = await db.db.query("SELECT gap_minutes, availability_revision::text AS revision FROM providers WHERE id = $1", [coach_id])
    hours = await db.db.query("SELECT weekday, start_time, end_time FROM provider_hours WHERE provider_id = $1 ORDER BY weekday, start_time", [coach_id])
    once = await db.db.query("SELECT on_date, start_time, end_time FROM provider_availability_once WHERE provider_id = $1", [coach_id])
    skips = await db.db.query("SELECT weekday FROM provider_availability_skips WHERE provider_id = $1", [coach_id])
    off = await db.db.query("SELECT id FROM provider_time_off WHERE provider_id = $1", [coach_id])
    return {"provider": provider, "hours": hours, "once": once, "skips": skips, "off": off}


async def test_gap_saves_bump_only_revision(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    coach_id = made["coach"]["providerId"]
    day = world.in_days(2)
    for tag, gap in [("a", 15), ("b", 30), ("c", 0), ("d", 30)]:
        before = await _state(coach_id)
        read = await _read(api, phone, day)
        out = await _gap(api, phone, gap, read["revision"], tag)
        assert (out.status_code, out.json()["unchanged"], out.json()["gapMinutes"], out.json()["revision"]) == (200, False, gap, read["revision"] + 1)
        after = await _state(coach_id)
        assert {k: v for k, v in after.items() if k != "provider"} == {k: v for k, v in before.items() if k != "provider"}
        assert after["provider"][0]["gap_minutes"] == gap
        fresh = await _read(api, phone, day)
        assert (fresh["gapMinutes"], fresh["revision"]) == (gap, read["revision"] + 1)


async def test_gap_returns_full_read_with_range(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    read = await _read(api, phone, world.in_days(2))
    out = await _gap(api, phone, 15, read["revision"], "r", range={"from": world.in_days(2), "to": world.in_days(4)})
    body = out.json()
    assert sorted(body.keys()) == sorted([*read.keys(), "unchanged"])
    assert (body["unchanged"], body["gapMinutes"], body["revision"]) == (False, 15, read["revision"] + 1)
    assert [d["date"] for d in body["days"]] == [world.in_days(2), world.in_days(3), world.in_days(4)]
    assert body["asOf"]


async def test_gap_defaults_to_today_and_accepts_far_range(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    read = await _read(api, phone, world.in_days(2))
    no_range = await _gap(api, phone, 15, read["revision"], "t")
    assert [d["date"] for d in no_range.json()["days"]] == [world.now_la().date().isoformat()]
    far = await _gap(api, phone, 30, no_range.json()["revision"], "f", range={"from": world.in_days(20), "to": world.in_days(20)})
    assert ([d["date"] for d in far.json()["days"]], far.json()["gapMinutes"]) == ([world.in_days(20)], 30)


async def test_gap_same_value_is_unchanged(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    coach_id = made["coach"]["providerId"]
    read = await _read(api, phone, world.in_days(2))
    before = await _state(coach_id)
    out = await _gap(api, phone, 0, read["revision"], "same")
    assert (out.json()["unchanged"], out.json()["gapMinutes"], out.json()["revision"]) == (True, 0, read["revision"])
    assert await _state(coach_id) == before


async def test_gap_stale_revision_conflicts_with_current_read(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    coach_id = made["coach"]["providerId"]
    day = world.in_days(2)
    first = await _read(api, phone, day)
    await _gap(api, phone, 15, first["revision"], "s1")
    before = await _state(coach_id)
    clash = await _gap(api, phone, 15, first["revision"], "s2")
    assert refusal(clash) == (409, "conflict", "stale_revision")
    details = clash.json()["error"]["details"]
    assert (details["gapMinutes"], details["revision"]) == (15, first["revision"] + 1)
    assert len(details["days"]) == 1 and details["asOf"]
    assert await _state(coach_id) == before


async def test_gap_hours_change_invalidates_old_revision(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    coach_id = made["coach"]["providerId"]
    day = world.in_days(2)
    first = await _read(api, phone, day)
    changed = await api.put("/v1/coach/hours", headers=phone, json={"hours": [{"weekday": 2, "startTime": "08:00", "endTime": "10:00"}]})
    assert changed.status_code == 200, changed.text[:200]
    after_hours = await _state(coach_id)
    assert len(after_hours["hours"]) == 1
    assert refusal(await _gap(api, phone, 30, first["revision"], "h"))[2] == "stale_revision"
    assert await _state(coach_id) == after_hours
    fresh = await _read(api, phone, day)
    assert (await _gap(api, phone, 30, fresh["revision"], "h2")).json()["gapMinutes"] == 30


async def test_gap_two_writers_one_wins(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    day = world.in_days(2)
    read = await _read(api, phone, day)
    won, lost = await asyncio.gather(_gap(api, phone, 15, read["revision"], "w1"), _gap(api, phone, 30, read["revision"], "w2"), return_exceptions=True)
    assert {won.status_code, lost.status_code} == {200, 409}
    ok = won if won.status_code == 200 else lost
    bad = lost if won.status_code == 200 else won
    assert refusal(bad)[2] == "stale_revision"
    row = (await db.db.query("SELECT gap_minutes AS gap FROM providers WHERE id = $1", [made["coach"]["providerId"]]))[0]
    assert row["gap"] == ok.json()["gapMinutes"]
    assert bad.json()["error"]["details"]["gapMinutes"] == row["gap"]


async def test_gap_rejects_bad_values_before_any_write(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    coach_id = made["coach"]["providerId"]
    read = await _read(api, phone, world.in_days(2))
    before = await _state(coach_id)
    for tag, body in [
        ("v7", {"gapMinutes": 7, "revision": read["revision"]}),
        ("v176", {"gapMinutes": 176, "revision": read["revision"]}),
        ("vneg", {"gapMinutes": -15, "revision": read["revision"]}),
        ("vstr", {"gapMinutes": "15", "revision": read["revision"]}),
        ("vnull", {"gapMinutes": None, "revision": read["revision"]}),
        ("vmiss", {"revision": read["revision"]}),
        ("vnorev", {"gapMinutes": 15}),
        ("vnegrev", {"gapMinutes": 15, "revision": -1}),
        ("vfloat", {"gapMinutes": 15, "revision": 1.5}),
        ("vstrrev", {"gapMinutes": 15, "revision": "1"}),
    ]:
        bad = await api.put("/v1/coach/lesson-gap", headers={**phone, "Idempotency-Key": f"gap-{tag}"}, json=body)
        assert bad.status_code == 422, (tag, bad.text[:200])
        assert await _state(coach_id) == before


async def test_gap_rejects_bad_range_before_any_write(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    coach_id = made["coach"]["providerId"]
    read = await _read(api, phone, world.in_days(2))
    before = await _state(coach_id)
    for tag, span in [("inv", {"from": world.in_days(5), "to": world.in_days(2)}), ("long", {"from": world.in_days(2), "to": world.in_days(60)})]:
        bad = await _gap(api, phone, 15, read["revision"], tag, range=span)
        assert refusal(bad)[2] == "range_invalid"
        assert await _state(coach_id) == before


async def test_gap_denied_for_players_and_visitors(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    coach_id = made["coach"]["providerId"]
    before = await _state(coach_id)
    player = await world.player()
    player_phone = await on_the_phone(player)
    denied = await api.put("/v1/coach/lesson-gap", headers={**player_phone, "Idempotency-Key": "gap-pl"}, json={"gapMinutes": 15, "revision": 0})
    assert denied.status_code in (401, 403), denied.text[:200]
    nobody = await api.put("/v1/coach/lesson-gap", headers={"Idempotency-Key": "gap-no"}, json={"gapMinutes": 15, "revision": 0})
    assert nobody.status_code in (401, 403), nobody.text[:200]
    assert await _state(coach_id) == before


async def test_gap_role_projects_without_changing_provider(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    coach_id = made["coach"]["providerId"]
    await db.db.query("UPDATE providers SET offers_hitting = true, hitting_minutes = 45 WHERE id = $1", [coach_id])
    day = world.in_days(2)
    read = (await api.get("/v1/coach/availability", headers=phone, params={"from": day, "to": day, "role": "hitting"})).json()
    out = await api.put(
        "/v1/coach/lesson-gap", headers={**phone, "Idempotency-Key": "gap-role-1"}, json={"gapMinutes": 15, "revision": read["revision"], "role": "hitting"}
    )
    assert out.json()["role"] == "hitting"
    assert (await db.db.query("SELECT gap_minutes AS gap FROM providers WHERE id = $1", [coach_id]))[0]["gap"] == 15


async def test_gap_racing_hours_set_one_wins(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    day = world.in_days(2)
    read = await _read(api, phone, day)
    gap, hours = await asyncio.gather(
        _gap(api, phone, 15, read["revision"], "race"),
        api.put("/v1/coach/hours", headers=phone, json={"hours": [{"weekday": 4, "startTime": "10:00", "endTime": "11:00"}]}),
        return_exceptions=True,
    )
    assert hours.status_code == 200, hours.text[:200]
    row = (await db.db.query("SELECT gap_minutes AS gap FROM providers WHERE id = $1", [made["coach"]["providerId"]]))[0]
    if gap.status_code == 200:
        assert row["gap"] == 15
    else:
        assert refusal(gap)[2] == "stale_revision"
        assert row["gap"] == 0
    names = await db.db.query("SELECT weekday FROM provider_hours WHERE provider_id = $1", [made["coach"]["providerId"]])
    assert [r["weekday"] for r in names] == [4]


async def test_hours_set_gap_passthrough(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    phone = made["phone"]
    with_gap = await api.put("/v1/coach/hours", headers=phone, json={"hours": HOURS, "gapMinutes": 15})
    assert (with_gap.json()["gapMinutes"], len(with_gap.json()["hours"])) == (15, len(HOURS))
    kept = await api.put("/v1/coach/hours", headers=phone, json={"hours": HOURS})
    assert kept.json()["gapMinutes"] == 15
    day = world.in_days(2)
    read = await _read(api, phone, day)
    assert (await _gap(api, phone, 30, read["revision"], "pass")).json()["gapMinutes"] == 30
    assert (await api.get("/v1/coach/hours", headers=phone)).json()["gapMinutes"] == 30


async def test_gap_web_session_needs_page_boundary(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    coach = made["coach"]
    day = world.in_days(2)
    web = await on_the_website(coach)
    read = (await api.get("/v1/coach/availability", headers=web, params={"from": day, "to": day})).json()
    denied = await api.put("/v1/coach/lesson-gap", headers={**web, "Idempotency-Key": "gap-web-no"}, json={"gapMinutes": 15, "revision": read["revision"]})
    assert refusal(denied) == (401, "unauthorized", "session_changed")
    page = await on_this_page(coach)
    saved = await api.put("/v1/coach/lesson-gap", headers={**page, "Idempotency-Key": "gap-web-yes"}, json={"gapMinutes": 15, "revision": read["revision"]})
    assert (saved.status_code, saved.json()["gapMinutes"]) == (200, 15)


async def test_gap_web_stale_revision_returns_snapshot(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    coach = made["coach"]
    day = world.in_days(2)
    page = await on_this_page(coach)
    read = (await api.get("/v1/coach/availability", headers=page, params={"from": day, "to": day})).json()
    clash = await api.put(
        "/v1/coach/lesson-gap", headers={**page, "Idempotency-Key": "gap-web-stale"}, json={"gapMinutes": 30, "revision": read["revision"] + 5}
    )
    assert refusal(clash) == (409, "conflict", "stale_revision")
    assert clash.json()["error"]["details"]["days"]
    bad_field = await api.put(
        "/v1/coach/lesson-gap",
        headers={**page, "Idempotency-Key": "gap-web-field"},
        json={"gapMinutes": 15, "revision": read["revision"], "role": "hitting"},
    )
    assert bad_field.status_code == 422


async def test_gap_web_read_serves_without_boundary(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    coach = made["coach"]
    day = world.in_days(2)
    web = await on_the_website(coach)
    page = await on_this_page(coach)
    assert (await api.get("/v1/coach/availability", headers=web, params={"from": day, "to": day})).status_code == 200
    assert (await api.get("/v1/coach/availability", headers=page, params={"from": day, "to": day})).status_code == 200


async def test_availability_read_wrong_session_is_401(api: httpx.AsyncClient) -> None:

    made = await _coach(api)
    coach = made["coach"]
    day = world.in_days(2)
    page = await on_this_page(coach)
    assert (await api.get("/v1/coach/availability", headers=page, params={"from": day, "to": day})).status_code == 200
    other = await create_session(db.db, coach["userId"], "web")
    mixed = {"cookie": f"{web_cookie_name()}={other['token']}", "origin": "http://api.test", "X-Page-Session": page["X-Page-Session"]}
    assert refusal(await api.get("/v1/coach/availability", headers=mixed, params={"from": day, "to": day})) == (
        401,
        "unauthorized",
        "session_changed",
    )
