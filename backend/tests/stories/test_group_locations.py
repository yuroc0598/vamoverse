from datetime import datetime
from uuid import uuid4
from zoneinfo import ZoneInfo

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone, refusal


async def _court(api: httpx.AsyncClient, coach: dict, name: str, lat: float | None = None, lng: float | None = None) -> str:
    body = {"name": name, "address": "2 Park Way"}
    if lat is not None:
        body.update({"latitude": lat, "longitude": lng})
    made = await api.post("/v1/coach/courts", headers={**(await on_the_phone(coach)), "Idempotency-Key": uuid4().hex}, json=body)
    assert made.status_code in (200, 201), made.text[:200]
    return made.json()["id"]


async def _world(api: httpx.AsyncClient) -> dict:
    coach = await world.coach("Coach Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    club = await _court(api, coach, "Club Court")
    park = await _court(api, coach, "Park Court", 37.33, -121.89)
    offering = await world.lesson(coach, kind="group", title="Clinic", capacity=4, audience="all", courtId=club, repeatWeekdays=[1], endDate=world.in_days(30))
    ids = [row["id"] for row in await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at", [offering["offering"]["id"]])]
    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Okafor")
    await world.booked(maya, ids[0])
    await world.booked(sam, ids[1])
    await db.db.query("UPDATE sessions SET court_id = $1 WHERE id = $2", [park, ids[0]])
    t1 = (await api.post("/v1/threads", headers=await on_the_phone(maya), json={"sessionId": ids[0]})).json()["threadId"]
    t2 = (await api.post("/v1/threads", headers=await on_the_phone(sam), json={"sessionId": ids[1]})).json()["threadId"]
    return {"coach": coach, "maya": maya, "sam": sam, "s1": ids[0], "s2": ids[1], "t1": t1, "t2": t2}


async def _locs(api: httpx.AsyncClient, viewer: dict, thread_id: str) -> httpx.Response:
    return await api.get(f"/v1/threads/{thread_id}/locations", headers=await on_the_phone(viewer))


async def test_nonmember_refused_and_family_sees_only_its_venue(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    eve = await world.player("Eve Stone")
    assert refusal(await _locs(api, eve, w["t1"]))[0] in (403, 404)
    got = (await _locs(api, w["maya"], w["t1"])).json()["locations"]
    assert len(got) == 1
    assert {k: got[0][k] for k in ("id", "title", "timezone", "lat", "lng", "address")} == {
        "id": w["s1"],
        "title": "Park Court",
        "timezone": "America/Los_Angeles",
        "lat": 37.33,
        "lng": -121.89,
        "address": "2 Park Way",
    }
    assert sorted(got[0].keys()) == ["address", "endsAt", "id", "lat", "lng", "session", "startsAt", "timezone", "title"]
    [s1row] = await db.db.query("SELECT starts_at, ends_at FROM sessions WHERE id = $1", [w["s1"]])
    assert datetime.fromisoformat(got[0]["startsAt"]) == s1row["starts_at"]
    assert datetime.fromisoformat(got[0]["endsAt"]) == s1row["ends_at"]
    start = s1row["starts_at"].astimezone(ZoneInfo("America/Los_Angeles"))
    assert got[0]["session"] == f"Group lesson, {start.strftime('%a')}, {start.strftime('%b')} {start.day}, {start.strftime('%-I %p')}"
    home = (await _locs(api, w["sam"], w["t2"])).json()["locations"]
    assert [(loc["title"], loc["session"]) for loc in home] == [("Park Court", "Home court")]
    assert [(loc["lat"], loc["lng"], loc["address"]) for loc in home] == [(37.33, -121.89, "2 Park Way")]
    assert all(loc["id"].startswith("crt_") and loc["timezone"] == "UTC" for loc in home)


async def test_guardian_sees_venue_through_child_booking_and_coach_matches(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Coach Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    park = await _court(api, coach, "Park Court", 37.33, -121.89)
    offering = await world.lesson(
        coach, kind="group", title="Juniors", capacity=4, audience="juniors", courtId=park, repeatWeekdays=[1], endDate=world.in_days(30)
    )
    session_id = (await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at", [offering["offering"]["id"]]))[0]["id"]
    dave = await world.player("Dave Kim")
    kid = await world.junior(dave, "Leo Kim", 2014)
    await db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    await world.booked(dave, session_id, playerIds=[kid["id"]])
    opened = await api.post("/v1/threads", headers=await on_the_phone(dave), json={"sessionId": session_id})
    thread_id = opened.json()["threadId"]
    got = (await _locs(api, dave, thread_id)).json()["locations"]
    assert [(loc["id"], loc["title"], loc["lat"], loc["lng"]) for loc in got] == [(session_id, "Park Court", 37.33, -121.89)]
    w = await _world(api)
    fam = (await _locs(api, w["maya"], w["t1"])).json()
    coa = (await _locs(api, w["coach"], w["t1"])).json()
    assert coa == fam and len(coa["locations"]) == 1


async def test_direct_thread_surfaces_enrolled_venue(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    low, high = sorted([w["coach"]["userId"], w["maya"]["userId"]])
    await db.db.query("INSERT INTO connections (user_a, user_b, source) VALUES ($1, $2, 'invite') ON CONFLICT DO NOTHING", [low, high])
    opened = await api.post("/v1/threads", headers=await on_the_phone(w["maya"]), json={"providerId": w["coach"]["providerId"]})
    assert opened.status_code in (200, 201), opened.text[:200]
    got = (await _locs(api, w["maya"], opened.json()["threadId"])).json()["locations"]
    assert [(loc["id"], loc["title"]) for loc in got] == [(w["s1"], "Park Court")]


async def test_blocks_refuse_both_actors(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    low, high = sorted([w["coach"]["userId"], w["maya"]["userId"]])
    await db.db.query("INSERT INTO connections (user_a, user_b, source) VALUES ($1, $2, 'invite') ON CONFLICT DO NOTHING", [low, high])
    opened = await api.post("/v1/threads", headers=await on_the_phone(w["maya"]), json={"providerId": w["coach"]["providerId"]})
    thread_id = opened.json()["threadId"]
    assert (await api.put(f"/v1/threads/{thread_id}/block", headers=await on_the_phone(w["maya"]), json={})).status_code == 204
    assert refusal(await _locs(api, w["maya"], thread_id))[0] in (403, 404)
    assert refusal(await _locs(api, w["coach"], thread_id))[0] in (403, 404)


async def test_direct_thread_marks_unrelated_family_venue_as_home_court(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    far = await _court(api, w["coach"], "Far Court", 38.0, -122.0)
    await db.db.query("UPDATE sessions SET court_id = $1 WHERE id = $2", [far, w["s2"]])
    low, high = sorted([w["coach"]["userId"], w["maya"]["userId"]])
    await db.db.query("INSERT INTO connections (user_a, user_b, source) VALUES ($1, $2, 'invite') ON CONFLICT DO NOTHING", [low, high])
    opened = await api.post("/v1/threads", headers=await on_the_phone(w["maya"]), json={"providerId": w["coach"]["providerId"]})
    thread_id = opened.json()["threadId"]
    for viewer in (w["maya"], w["coach"]):
        got = (await _locs(api, viewer, thread_id)).json()["locations"]
        dated = [(loc["id"], loc["title"]) for loc in got if loc["session"] != "Home court"]
        assert dated == [(w["s1"], "Park Court")]
        assert [(loc["title"], loc["session"]) for loc in got if loc["id"] != w["s1"]] == [("Far Court", "Home court")]


async def test_coach_block_refuses_both_actors(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    low, high = sorted([w["coach"]["userId"], w["maya"]["userId"]])
    await db.db.query("INSERT INTO connections (user_a, user_b, source) VALUES ($1, $2, 'invite') ON CONFLICT DO NOTHING", [low, high])
    opened = await api.post("/v1/threads", headers=await on_the_phone(w["maya"]), json={"providerId": w["coach"]["providerId"]})
    thread_id = opened.json()["threadId"]
    assert (await api.put(f"/v1/threads/{thread_id}/block", headers=await on_the_phone(w["coach"]), json={})).status_code == 204
    assert refusal(await _locs(api, w["maya"], thread_id))[0] in (403, 404)
    assert refusal(await _locs(api, w["coach"], thread_id))[0] in (403, 404)


async def test_direct_thread_without_coords_is_empty(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Coach Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    plain = await _court(api, coach, "Plain Court")
    offering = await world.lesson(coach, kind="group", title="Clinic", capacity=4, audience="all", courtId=plain)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering["offering"]["id"]])
    maya = await world.player("Maya Chen")
    await world.booked(maya, session["id"])
    low, high = sorted([coach["userId"], maya["userId"]])
    await db.db.query("INSERT INTO connections (user_a, user_b, source) VALUES ($1, $2, 'invite') ON CONFLICT DO NOTHING", [low, high])
    opened = await api.post("/v1/threads", headers=await on_the_phone(maya), json={"providerId": coach["providerId"]})
    assert (await _locs(api, maya, opened.json()["threadId"])).json()["locations"] == []
