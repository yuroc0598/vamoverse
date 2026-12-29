from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone, refusal

FULL = {
    "time": "Saturdays 9:00 AM",
    "place": {"name": "Riverside Courts", "note": "Court 4"},
    "description": "Bring water",
    "plan": "Footwork, then serve routines",
}


async def _session_world(api: httpx.AsyncClient) -> dict:
    coach = await world.coach("Coach Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    maya = await world.player("Maya Chen")
    offering = await world.lesson(
        coach,
        kind="group",
        title="Clinic",
        capacity=10,
        audience="all",
        description="Drills and points",
        locationName="Fremont Courts",
        locationNote="Park by gate B",
        repeatWeekdays=[3],
        endDate=world.in_days(30),
    )
    session_id = (await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at", [offering["offering"]["id"]]))[0]["id"]
    await world.booked(maya, session_id)
    opened = await api.post("/v1/threads", headers=await on_the_phone(coach), json={"sessionId": session_id})
    assert opened.status_code in (200, 201), opened.text[:200]
    return {"coach": coach, "maya": maya, "offering": offering, "thread_id": opened.json()["threadId"]}


async def _details(api: httpx.AsyncClient, viewer: dict, thread_id: str) -> dict:
    seen = await api.get(f"/v1/threads/{thread_id}/details", headers=await on_the_phone(viewer))
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()


async def test_saves_for_event_and_student_groups(api: httpx.AsyncClient) -> None:
    w = await _session_world(api)
    coach, maya = w["coach"], w["maya"]
    camp = await world.camp(coach)
    await world.registered(maya, camp)
    event_thread = (await api.post("/v1/threads", headers=await on_the_phone(coach), json={"eventId": camp["event"]["id"]})).json()["threadId"]
    saved = await api.put(
        f"/v1/threads/{event_thread}/details",
        headers=await on_the_phone(coach),
        json={"time": "Mornings", "place": {"name": "Bay Courts", "note": None}, "description": None, "plan": None},
    )
    assert saved.json() == {"changed": True}, saved.text[:200]
    assert await _details(api, maya, event_thread) == {
        **await _details(api, maya, event_thread),
        "kind": "event",
        "time": "Mornings",
        "place": {"name": "Bay Courts", "note": None},
        "description": None,
        "plan": None,
    }
    [player] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [maya["userId"]])
    made = await api.post(
        "/v1/coach/groups",
        headers={**(await on_the_phone(coach)), "Idempotency-Key": uuid4().hex},
        json={"name": "Drill crew", "playerIds": [player["id"]]},
    )
    assert made.status_code == 201, made.text[:200]
    group_thread = made.json()["threadId"]
    blank = await _details(api, maya, group_thread)
    assert (blank["time"], blank["place"], blank["description"], blank["plan"]) == (None, None, None, None)
    saved = await api.put(f"/v1/threads/{group_thread}/details", headers=await on_the_phone(coach), json=FULL)
    assert saved.json() == {"changed": True}
    assert await _details(api, maya, group_thread) == {**blank, "kind": "group", **FULL}


async def test_direct_save_refused_for_owner_and_member(api: httpx.AsyncClient) -> None:
    w = await _session_world(api)
    low, high = sorted([w["coach"]["userId"], w["maya"]["userId"]])
    await db.db.query("INSERT INTO connections (user_a, user_b, source) VALUES ($1, $2, 'invite') ON CONFLICT DO NOTHING", [low, high])
    opened = await api.post("/v1/threads", headers=await on_the_phone(w["maya"]), json={"providerId": w["coach"]["providerId"]})
    direct = opened.json()["threadId"]
    assert refusal(await api.put(f"/v1/threads/{direct}/details", headers=await on_the_phone(w["coach"]), json=FULL)) == (
        400,
        "bad_request",
        None,
    )
    assert refusal(await api.put(f"/v1/threads/{direct}/details", headers=await on_the_phone(w["maya"]), json=FULL))[0] == 403


async def test_cohost_save_refused(api: httpx.AsyncClient) -> None:
    w = await _session_world(api)
    nina = await world.player("Nina Park")
    camp = await world.camp(w["coach"], audience="adults")
    await db.db.query(
        "INSERT INTO event_hosts (id, event_id, user_id, role, status) VALUES ($1, $2, $3, 'cohost', 'accepted')",
        [f"eho_{uuid4().hex[:12]}", camp["event"]["id"], nina["userId"]],
    )
    event_thread = (await api.post("/v1/threads", headers=await on_the_phone(w["coach"]), json={"eventId": camp["event"]["id"]})).json()["threadId"]
    assert refusal(await api.put(f"/v1/threads/{event_thread}/details", headers=await on_the_phone(nina), json=FULL))[0] == 403
    assert (await _details(api, nina, event_thread))["can"]["edit"] is False
    assert (await api.put(f"/v1/threads/{event_thread}/details", headers=await on_the_phone(w["coach"]), json=FULL)).json() == {"changed": True}


async def test_legacy_row_and_whitespace_rules(api: httpx.AsyncClient) -> None:
    w = await _session_world(api)
    coach, thread_id = w["coach"], w["thread_id"]
    await db.db.query("INSERT INTO chat_group_details (conversation_id, plan, description) VALUES ($1, 'Serve first', 'Group notes')", [thread_id])
    shown = await _details(api, w["maya"], thread_id)
    assert (shown["plan"], shown["description"]) == ("Serve first", "Group notes")
    saved = await api.put(
        f"/v1/threads/{thread_id}/details",
        headers=await on_the_phone(coach),
        json={"time": shown["time"], "place": shown["place"], "description": "Group notes", "plan": "Serve first, then points"},
    )
    assert saved.json() == {"changed": True}
    assert await db.db.query("SELECT plan, description, time_text, place_name FROM chat_group_details") == [
        {"plan": "Serve first, then points", "description": "Group notes", "time_text": None, "place_name": None}
    ]
    await db.db.query(
        "UPDATE offerings SET description = '  Drills and points  ', location_name = ' Fremont Courts ', location_note = '  Park by gate B  ' WHERE id = $1",
        [w["offering"]["offering"]["id"]],
    )
    await db.db.query(
        "UPDATE chat_group_details SET plan = '  Serve first  ', description = NULL, time_text = NULL, place_name = NULL WHERE conversation_id = $1",
        [thread_id],
    )
    shown = await _details(api, w["maya"], thread_id)
    assert shown["description"] == "  Drills and points  "
    assert shown["place"] == {"name": " Fremont Courts ", "note": "  Park by gate B  "}
    saved = await api.put(
        f"/v1/threads/{thread_id}/details",
        headers=await on_the_phone(coach),
        json={"time": shown["time"], "place": shown["place"], "description": shown["description"], "plan": shown["plan"]},
    )
    assert saved.json() == {"changed": False}
    assert (await db.db.query("SELECT plan FROM chat_group_details"))[0]["plan"] == "  Serve first  "
    saved = await api.put(
        f"/v1/threads/{thread_id}/details",
        headers=await on_the_phone(coach),
        json={"time": "Custom time", "place": shown["place"], "description": shown["description"], "plan": shown["plan"]},
    )
    assert saved.json() == {"changed": True}
    assert await db.db.query("SELECT time_text, place_name, place_note, description, plan FROM chat_group_details") == [
        {"time_text": "Custom time", "place_name": None, "place_note": None, "description": None, "plan": "  Serve first  "}
    ]
