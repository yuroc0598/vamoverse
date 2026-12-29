import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone, refusal


async def _coach_world(api: httpx.AsyncClient) -> dict:
    coach = await world.coach("E2 Coach")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    return {"coach": coach}


async def test_offering_thread_carries_ids_and_next_session(api: httpx.AsyncClient) -> None:
    w = await _coach_world(api)
    coach = w["coach"]
    offering = await world.lesson(coach, kind="group", title="Saturday Clinic", capacity=8, startDate=world.in_days(10), startTime="10:00")
    [builder] = await db.db.query("SELECT id FROM offerings WHERE id = $1", [offering["offering"]["id"]])
    assert builder["id"] == offering["offering"]["id"]
    started = await api.post("/v1/threads", headers=await on_the_phone(coach), json={"offeringId": offering["offering"]["id"]})
    assert started.status_code in (200, 201), started.text[:200]
    thread_id = started.json()["threadId"]
    [next_session] = await db.db.query(
        "SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at LIMIT 1", [offering["offering"]["id"]]
    )
    seen = await api.get(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(coach))
    view = seen.json()["thread"]
    assert view["offeringId"] == offering["offering"]["id"]
    assert view["eventId"] is None and view["optionId"] is None
    assert view["nextOccurrenceSessionId"] == next_session["id"]
    listed = await api.get("/v1/threads", headers=await on_the_phone(coach))
    item = next(t for t in listed.json()["items"] if t["id"] == thread_id)
    assert item["offeringId"] == offering["offering"]["id"]
    assert item["nextOccurrenceSessionId"] == next_session["id"]


async def test_event_thread_carries_event_and_advancing_day(api: httpx.AsyncClient) -> None:
    w = await _coach_world(api)
    coach = w["coach"]
    camp = await world.camp(coach)
    first = (await db.db.query("SELECT id FROM event_days WHERE event_id = $1 AND status = 'scheduled' ORDER BY starts_at", [camp["event"]["id"]]))[0]
    started = await api.post("/v1/threads", headers=await on_the_phone(coach), json={"eventId": camp["event"]["id"]})
    assert started.status_code in (200, 201), started.text[:200]
    thread_id = started.json()["threadId"]
    seen = await api.get(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(coach))
    view = seen.json()["thread"]
    assert view["eventId"] == camp["event"]["id"]
    assert view["offeringId"] is None and view["optionId"] is None
    assert view["nextOccurrenceSessionId"] == first["id"]
    await db.db.query("UPDATE event_days SET status = 'cancelled' WHERE id = $1", [first["id"]])
    again = await api.get(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(coach))
    second = (await db.db.query("SELECT id FROM event_days WHERE event_id = $1 AND status = 'scheduled' ORDER BY starts_at", [camp["event"]["id"]]))[0]
    assert again.json()["thread"]["nextOccurrenceSessionId"] == second["id"]


async def test_list_block_state_matches_read_view(api: httpx.AsyncClient) -> None:
    w = await _coach_world(api)
    coach = w["coach"]
    family = await world.player("E2 Fan")
    low, high = sorted([coach["userId"], family["userId"]])
    await db.db.query("INSERT INTO connections (user_a, user_b, source) VALUES ($1, $2, 'invite') ON CONFLICT DO NOTHING", [low, high])
    opened = await api.post("/v1/threads", headers=await on_the_phone(family), json={"providerId": coach["providerId"]})
    assert opened.status_code in (200, 201), opened.text[:200]
    thread_id = opened.json()["threadId"]
    assert (await api.post(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(family), json={"body": "hi"})).status_code == 201

    async def item(viewer: dict) -> dict:
        listed = await api.get("/v1/threads", headers=await on_the_phone(viewer))
        return next(t for t in listed.json()["items"] if t["id"] == thread_id)

    listed = await api.get("/v1/threads", headers=await on_the_phone(family))
    got = next(t for t in listed.json()["items"] if t["id"] == thread_id)
    assert (got["canBlock"], got["iBlocked"]) == (True, False)
    assert (await api.put(f"/v1/threads/{thread_id}/block", headers=await on_the_phone(family), json={})).status_code == 204
    assert (await item(family))["iBlocked"] is True
    coach_item = await item(coach)
    assert coach_item["canBlock"] is True and coach_item["iBlocked"] is False


async def test_direct_views_carry_null_source_ids(api: httpx.AsyncClient) -> None:
    w = await _coach_world(api)
    coach = w["coach"]
    family = await world.player("E2 Fan")
    low, high = sorted([coach["userId"], family["userId"]])
    await db.db.query("INSERT INTO connections (user_a, user_b, source) VALUES ($1, $2, 'invite') ON CONFLICT DO NOTHING", [low, high])
    opened = await api.post("/v1/threads", headers=await on_the_phone(family), json={"providerId": coach["providerId"]})
    assert opened.status_code in (200, 201), opened.text[:200]
    thread_id = opened.json()["threadId"]
    seen = await api.get(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(family))
    view = seen.json()["thread"]
    assert view["offeringId"] is None and view["eventId"] is None and view["nextOccurrenceSessionId"] is None
    assert refusal(await api.get("/v1/threads/cnv_missing/details", headers=await on_the_phone(family)))[0] == 404
