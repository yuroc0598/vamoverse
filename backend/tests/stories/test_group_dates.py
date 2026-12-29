from datetime import datetime, timedelta

import httpx

from app.core import db, settings
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories.conftest import base_env


async def _series(coach: dict) -> dict:
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    days = {"repeatWeekdays": [world.weekday_in(30)], "endDate": world.in_days(30)}
    return await world.lesson(coach, kind="group", title="Clinic", capacity=10, audience="all", **days)


async def _session_ids(offering_id: str) -> list:
    return [row["id"] for row in await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at", [offering_id])]


async def _dates(api: httpx.AsyncClient, viewer: dict, thread_id: str) -> list:
    answer = await api.get(f"/v1/threads/{thread_id}/dates", headers=await on_the_phone(viewer))
    assert answer.status_code == 200, answer.text[:200]
    return answer.json()["dates"]


async def test_series_dates_resolve_per_date_threads(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Coach Rivera")
    parent = await world.player("Maya Chen")
    offering = await _series(coach)
    await db.db.query("UPDATE offerings SET chat_mode = 'dates' WHERE id = $1", [offering["offering"]["id"]])
    first = (await _session_ids(offering["offering"]["id"]))[0]
    await world.booked(parent, first)
    started = await api.post("/v1/threads", headers=await on_the_phone(coach), json={"sessionId": first})
    assert started.status_code in (200, 201), started.text[:200]
    thread_id = started.json()["threadId"]
    dates = await _dates(api, coach, thread_id)
    assert len(dates) > 1
    mine = next(d for d in dates if d["threadId"] == thread_id)
    assert mine["sessionId"] == first
    assert mine["timezone"] == "America/Los_Angeles" and mine["preview"] is None
    assert mine["startsAt"] < mine["endsAt"]
    others = [d for d in dates if d["sessionId"] != first]
    assert others and all(d["sessionId"] is not None and d["dayId"] is None for d in others)
    mine_parent = await _dates(api, parent, thread_id)
    assert [d["sessionId"] for d in mine_parent] == [first]
    assert mine_parent[0]["threadId"] == thread_id


async def test_date_previews_truncate_server_side(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Coach Rivera")
    parent = await world.player("Maya Chen")
    offering = await _series(coach)
    await db.db.query("UPDATE offerings SET chat_mode = 'dates' WHERE id = $1", [offering["offering"]["id"]])
    ids = await _session_ids(offering["offering"]["id"])
    await world.booked(parent, ids[0])
    second = await api.post("/v1/threads", headers=await on_the_phone(coach), json={"sessionId": ids[1]})
    thread_id = second.json()["threadId"]
    assert (await api.post(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(coach), json={"body": "Bring water."})).status_code == 201
    assert (await api.post(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(coach), json={"body": "x" * 200})).status_code == 201
    dates = await _dates(api, coach, thread_id)
    assert next(d for d in dates if d["sessionId"] == ids[0])["preview"] is None
    assert next(d for d in dates if d["sessionId"] == ids[1])["preview"] == f"{'x' * 157}…"


async def test_hidden_dates_are_per_viewer(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Coach Rivera")
    parent = await world.player("Maya Chen")
    offering = await _series(coach)
    first = (await _session_ids(offering["offering"]["id"]))[0]
    await world.booked(parent, first)
    started = await api.post("/v1/threads", headers=await on_the_phone(coach), json={"sessionId": first})
    thread_id = started.json()["threadId"]
    before = await _dates(api, coach, thread_id)
    parent_before = await _dates(api, parent, thread_id)
    assert len(parent_before) == 1
    hidden = await api.put(f"/v1/threads/{thread_id}/hidden-dates/{before[0]['date']}", headers=await on_the_phone(coach))
    assert hidden.status_code == 204, hidden.text[:200]
    assert [d["date"] for d in await _dates(api, coach, thread_id)] == [d["date"] for d in before[1:]]
    assert await _dates(api, parent, thread_id) == parent_before
    restored = await api.request("DELETE", f"/v1/threads/{thread_id}/hidden-dates/{before[0]['date']}", headers=await on_the_phone(coach))
    assert restored.status_code == 204, restored.text[:200]
    assert len(await _dates(api, coach, thread_id)) == len(before)


async def test_hidden_date_rows_stay_viewer_scoped(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Coach Rivera")
    dave = await world.player("Dave Kim")
    sam = await world.player("Sam Okafor")
    offering = await _series(coach)
    first = (await _session_ids(offering["offering"]["id"]))[0]
    await world.booked(dave, first)
    await world.booked(sam, first)
    started = await api.post("/v1/threads", headers=await on_the_phone(coach), json={"sessionId": first})
    thread_id = started.json()["threadId"]
    before = await _dates(api, coach, thread_id)
    assert (await api.put(f"/v1/threads/{thread_id}/hidden-dates/{before[0]['date']}", headers=await on_the_phone(coach))).status_code == 204
    assert await db.db.query("SELECT user_id AS id, date FROM chat_thread_removed_dates") == [{"id": coach["userId"], "date": before[0]["date"]}]
    assert len(await _dates(api, sam, thread_id)) == 1
    assert (await api.put(f"/v1/threads/{thread_id}/hidden-dates/{before[0]['date']}", headers=await on_the_phone(sam))).status_code == 204
    assert (await db.db.query("SELECT count(*)::int AS n FROM chat_thread_removed_dates"))[0]["n"] == 2
    assert (await api.request("DELETE", f"/v1/threads/{thread_id}/hidden-dates/{before[0]['date']}", headers=await on_the_phone(coach))).status_code == 204
    assert len(await _dates(api, coach, thread_id)) == len(before)
    assert await _dates(api, sam, thread_id) == []
    assert await db.db.query("SELECT user_id AS id FROM chat_thread_removed_dates") == [{"id": sam["userId"]}]


async def test_date_writes_refuse_bad_dates_and_strangers(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Coach Rivera")
    parent = await world.player("Maya Chen")
    offering = await _series(coach)
    first = (await _session_ids(offering["offering"]["id"]))[0]
    await world.booked(parent, first)
    started = await api.post("/v1/threads", headers=await on_the_phone(coach), json={"sessionId": first})
    thread_id = started.json()["threadId"]
    before = await _dates(api, coach, thread_id)
    bad = await api.put(f"/v1/threads/{thread_id}/hidden-dates/tomorrow", headers=await on_the_phone(coach))
    assert refusal(bad) == (400, "bad_request", "date_invalid"), bad.text[:200]
    stranger = await world.player("Rae Outsider")
    assert refusal(await api.get(f"/v1/threads/{thread_id}/dates", headers=await on_the_phone(stranger)))[0] == 404
    assert refusal(await api.put(f"/v1/threads/{thread_id}/hidden-dates/{before[0]['date']}", headers=await on_the_phone(stranger)))[0] == 404
    assert refusal(await api.request("DELETE", f"/v1/threads/{thread_id}/hidden-dates/{before[0]['date']}", headers=await on_the_phone(stranger)))[0] == 404
    assert (await db.db.query("SELECT count(*)::int AS n FROM chat_thread_removed_dates"))[0]["n"] == 0


async def test_dates_follow_the_business_clock(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Coach Rivera")
    parent = await world.player("Maya Chen")
    offering = await _series(coach)
    first = (await _session_ids(offering["offering"]["id"]))[0]
    await world.booked(parent, first)
    started = await api.post("/v1/threads", headers=await on_the_phone(coach), json={"sessionId": first})
    thread_id = started.json()["threadId"]
    full = await _dates(api, coach, thread_id)
    assert len(full) > 1
    future = world.now_utc() + timedelta(days=40)
    settings.override({**base_env(), "VAMO_FIXTURE_BUSINESS_NOW": future.strftime("%Y-%m-%dT%H:%M:%S.000Z")})
    try:
        rows = await _dates(api, coach, thread_id)
        assert [d["date"] for d in rows] == [full[-1]["date"]]
    finally:
        settings.override(base_env())


async def test_date_links_need_per_date_membership(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Coach Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    offering = await world.lesson(coach, kind="group", title="JD", capacity=4, audience="all", startDate=world.in_days(2), repeatWeekdays=[2, 4])
    await db.db.query("UPDATE offerings SET chat_mode = 'dates' WHERE id = $1", [offering["offering"]["id"]])
    ids = await _session_ids(offering["offering"]["id"])
    assert len(ids) >= 2
    dave = await world.player("Dave Kim")
    maya = await world.player("Maya Chen")
    await world.booked(dave, ids[0])
    await world.booked(maya, ids[1])
    thread_a = (await api.post("/v1/threads", headers=await on_the_phone(dave), json={"sessionId": ids[0]})).json()["threadId"]
    thread_b = (await api.post("/v1/threads", headers=await on_the_phone(maya), json={"sessionId": ids[1]})).json()["threadId"]
    assert thread_a != thread_b
    assert (await api.post(f"/v1/threads/{thread_a}/messages", headers=await on_the_phone(dave), json={"body": "See you Tuesday"})).status_code == 201
    assert (await api.post(f"/v1/threads/{thread_b}/messages", headers=await on_the_phone(maya), json={"body": "Leo is bringing a friend"})).status_code == 201
    dave_rows = await _dates(api, dave, thread_a)
    assert [r["sessionId"] for r in dave_rows] == [ids[0]]
    row_a = dave_rows[0]
    assert (row_a["threadId"], row_a["preview"]) == (thread_a, "See you Tuesday")
    maya_rows = await _dates(api, maya, thread_b)
    assert [r["sessionId"] for r in maya_rows] == [ids[1]]
    assert (maya_rows[0]["threadId"], maya_rows[0]["preview"]) == (thread_b, "Leo is bringing a friend")


async def test_thread_list_defers_session_times_to_date_rows(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Coach Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    parent = await world.player("Dave Kim")
    kid = await world.junior(parent, "Leo", 2016)
    await db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    offering = await world.lesson(coach, kind="group", title="Junior Development", capacity=4, audience="juniors", startTime="18:00", repeatWeekdays=[3, 4])
    first = (await _session_ids(offering["offering"]["id"]))[0]
    await world.booked(parent, first, playerIds=[kid["id"]])
    [sess] = await db.db.query(
        "SELECT starts_at AS s, ends_at AS e, timezone AS tz FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1", [first]
    )
    listed = await api.get("/v1/threads", headers=await on_the_phone(parent))
    classes = [t for t in listed.json()["items"] if t.get("kind") == "offering"]
    assert classes
    for thread in listed.json()["items"]:
        assert thread["sessionStartsAt"] is None and thread["sessionEndsAt"] is None and thread["sessionTimezone"] is None
    series = classes[0]["id"]
    rows = await _dates(api, parent, series)
    mine = next(r for r in rows if r["sessionId"] == first)
    assert datetime.fromisoformat(mine["startsAt"]) == sess["s"] and datetime.fromisoformat(mine["endsAt"]) == sess["e"]
    assert mine["timezone"] == sess["tz"]


async def test_coach_sees_every_date_row(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Coach Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    offering = await world.lesson(coach, kind="group", title="JD", capacity=4, audience="all", startDate=world.in_days(2), repeatWeekdays=[2, 4])
    ids = await _session_ids(offering["offering"]["id"])
    assert len(ids) >= 2
    dave = await world.player("Dave Kim")
    maya = await world.player("Maya Chen")
    await world.booked(dave, ids[0])
    await world.booked(maya, ids[1])
    thread_a = (await api.post("/v1/threads", headers=await on_the_phone(dave), json={"sessionId": ids[0]})).json()["threadId"]
    thread_b = (await api.post("/v1/threads", headers=await on_the_phone(maya), json={"sessionId": ids[1]})).json()["threadId"]
    assert thread_a == thread_b
    rows = await _dates(api, coach, thread_a)
    by_session = {r["sessionId"]: r for r in rows}
    assert ids[0] in by_session and ids[1] in by_session
    assert all(r["threadId"] is None for r in rows)
