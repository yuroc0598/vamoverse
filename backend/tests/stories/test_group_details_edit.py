import asyncio

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone, refusal


async def _world() -> dict:
    coach = await world.coach("Coach Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Okafor")
    stranger = await world.player("Rae Outsider")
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
    await world.booked(sam, session_id)
    return {"coach": coach, "maya": maya, "sam": sam, "stranger": stranger, "offering": offering, "session_id": session_id}


async def _thread(api: httpx.AsyncClient, coach: dict, session_id: str) -> str:
    started = await api.post("/v1/threads", headers=await on_the_phone(coach), json={"sessionId": session_id})
    assert started.status_code in (200, 201), started.text[:200]
    listed = await api.get("/v1/threads", headers=await on_the_phone(coach))
    assert listed.status_code == 200, listed.text[:200]
    return started.json()["threadId"]


async def _details(api: httpx.AsyncClient, viewer: dict, thread_id: str) -> dict:
    seen = await api.get(f"/v1/threads/{thread_id}/details", headers=await on_the_phone(viewer))
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()


def _over(shown: dict, **changes: object) -> dict:
    body = {"time": shown["time"], "place": shown["place"], "description": shown["description"], "plan": shown.get("plan")}
    body.update(changes)
    return body


async def _save(api: httpx.AsyncClient, coach: dict, thread_id: str, over: dict | None = None) -> httpx.Response:
    body = {
        "time": "Saturdays 9:00 AM",
        "place": {"name": "Riverside Courts", "note": "Court 4"},
        "description": "Bring water",
        "plan": "Footwork, then serve routines",
    }
    if over is not None:
        body.update(over)
    return await api.put(f"/v1/threads/{thread_id}/details", headers=await on_the_phone(coach), json=body)


async def _detail_rows() -> int:
    return (await db.db.query("SELECT count(*)::int AS n FROM chat_group_details"))[0]["n"]


async def test_owner_save_returns_changed_and_read_shows_it(api: httpx.AsyncClient) -> None:
    w = await _world()
    thread_id = await _thread(api, w["coach"], w["session_id"])
    assert (await _save(api, w["coach"], thread_id)).json() == {"changed": True}
    seen = await _details(api, w["maya"], thread_id)
    assert (seen["time"], seen["place"], seen["description"], seen["plan"]) == (
        "Saturdays 9:00 AM",
        {"name": "Riverside Courts", "note": "Court 4"},
        "Bring water",
        "Footwork, then serve routines",
    )
    [offering] = await db.db.query("SELECT location_name AS name, description FROM offerings WHERE id = $1", [w["offering"]["offering"]["id"]])
    assert (offering["name"], offering["description"]) == ("Fremont Courts", "Drills and points")
    assert (await _details(api, w["coach"], thread_id))["can"]["edit"] is True


async def test_save_refusals_write_nothing(api: httpx.AsyncClient) -> None:
    w = await _world()
    thread_id = await _thread(api, w["coach"], w["session_id"])
    assert refusal(await _save(api, w["maya"], thread_id))[0] == 403
    assert refusal(await _save(api, w["stranger"], thread_id))[0] == 404
    missing = await api.put(
        "/v1/threads/cnv_missing/details",
        headers=await on_the_phone(w["coach"]),
        json={"time": "x", "place": {"name": "y", "note": None}, "description": None, "plan": None},
    )
    assert refusal(missing)[0] == 404
    assert await _detail_rows() == 0
    assert (await _details(api, w["maya"], thread_id))["can"]["edit"] is False


async def test_save_after_end_is_refused(api: httpx.AsyncClient) -> None:
    w = await _world()
    thread_id = await _thread(api, w["coach"], w["session_id"])
    assert (await _details(api, w["coach"], thread_id))["can"]["edit"] is True
    await db.db.query("UPDATE sessions SET status = 'cancelled' WHERE offering_id = $1", [w["offering"]["offering"]["id"]])
    denied = await _save(api, w["coach"], thread_id)
    assert refusal(denied) == (403, "forbidden", "group_ended"), denied.text[:200]
    assert await _detail_rows() == 0
    assert (await _details(api, w["coach"], thread_id))["ended"] is True
    assert (await _details(api, w["coach"], thread_id))["can"]["edit"] is False


async def test_save_rejects_bad_input(api: httpx.AsyncClient) -> None:
    w = await _world()
    thread_id = await _thread(api, w["coach"], w["session_id"])
    bad = [
        {"time": ""},
        {"time": "   "},
        {"time": "x" * 121},
        {"place": {"name": "", "note": None}},
        {"place": {"name": "x" * 121, "note": None}},
        {"place": {"name": "Court", "note": "x" * 501}},
        {"place": {"name": "Court", "note": None, "extra": 1}},
        {"description": "x" * 4001},
        {"plan": "x" * 2001},
        {"time": 5},
        {"extra": True},
    ]
    for over in bad:
        answer = await _save(api, w["coach"], thread_id, over)
        assert answer.status_code == 422, (over, answer.status_code, answer.text[:160])
    assert await _detail_rows() == 0


async def test_same_values_change_nothing_and_derived_stays_live(api: httpx.AsyncClient) -> None:
    w = await _world()
    thread_id = await _thread(api, w["coach"], w["session_id"])
    shown = await _details(api, w["maya"], thread_id)
    assert (await _save(api, w["coach"], thread_id, _over(shown))).json() == {"changed": False}
    assert await _detail_rows() == 0
    await db.db.query("UPDATE offerings SET location_name = 'Moved Courts' WHERE id = $1", [w["offering"]["offering"]["id"]])
    assert (await _details(api, w["maya"], thread_id))["place"] == {"name": "Moved Courts", "note": "Park by gate B"}


async def test_clearing_description_keeps_a_blank_until_published_returns(api: httpx.AsyncClient) -> None:
    w = await _world()
    thread_id = await _thread(api, w["coach"], w["session_id"])
    shown = await _details(api, w["maya"], thread_id)
    assert shown["description"] == "Drills and points"
    assert (await _save(api, w["coach"], thread_id, _over(shown, description=None, plan=None))).json() == {"changed": True}
    assert (await _details(api, w["maya"], thread_id))["description"] is None
    assert (await db.db.query("SELECT description FROM chat_group_details"))[0]["description"] == ""
    assert (await db.db.query("SELECT description FROM offerings WHERE id = $1", [w["offering"]["offering"]["id"]]))[0]["description"] == "Drills and points"
    await db.db.query("UPDATE offerings SET description = 'Changed published text' WHERE id = $1", [w["offering"]["offering"]["id"]])
    assert (await _details(api, w["maya"], thread_id))["description"] is None
    assert (await _save(api, w["coach"], thread_id, _over(shown, description="Changed published text", plan=None))).json() == {"changed": True}
    assert (await db.db.query("SELECT description FROM chat_group_details"))[0]["description"] is None
    assert (await _details(api, w["maya"], thread_id))["description"] == "Changed published text"


async def test_matching_derived_values_clear_overrides(api: httpx.AsyncClient) -> None:
    w = await _world()
    thread_id = await _thread(api, w["coach"], w["session_id"])
    derived = await _details(api, w["maya"], thread_id)
    await _save(api, w["coach"], thread_id, _over(derived, time="Custom time", place={"name": "Custom", "note": None}, plan=None))
    assert await db.db.query("SELECT time_text, place_name, place_note FROM chat_group_details") == [
        {"time_text": "Custom time", "place_name": "Custom", "place_note": None}
    ]
    assert (await _save(api, w["coach"], thread_id, _over(derived, plan=None))).json() == {"changed": True}
    assert await db.db.query("SELECT time_text, place_name, place_note FROM chat_group_details") == [
        {"time_text": None, "place_name": None, "place_note": None}
    ]
    assert await _details(api, w["maya"], thread_id) == derived


async def test_save_never_syncs_members(api: httpx.AsyncClient) -> None:
    w = await _world()
    thread_id = await _thread(api, w["coach"], w["session_id"])
    await db.db.query("DELETE FROM conversation_members WHERE conversation_id = $1", [thread_id])
    assert (await _save(api, w["coach"], thread_id)).json() == {"changed": True}
    assert (await db.db.query("SELECT count(*)::int AS n FROM conversation_members WHERE conversation_id = $1", [thread_id]))[0]["n"] == 0


async def test_concurrent_saves_leave_one_consistent_state(api: httpx.AsyncClient) -> None:
    w = await _world()
    thread_id = await _thread(api, w["coach"], w["session_id"])
    headers = await on_the_phone(w["coach"])

    async def save(i: int) -> httpx.Response:
        return await api.put(
            f"/v1/threads/{thread_id}/details",
            headers=headers,
            json={"time": f"Time {i}", "place": {"name": "Riverside Courts", "note": "Court 4"}, "description": "Bring water", "plan": f"Plan {i}"},
        )

    async def read() -> dict:
        return await api.get(f"/v1/threads/{thread_id}/details", headers=await on_the_phone(w["maya"]))

    outcomes = await asyncio.gather(*[save(i) for i in range(6)], *[read() for _ in range(6)], return_exceptions=True)
    assert all(not isinstance(out, Exception) and (not isinstance(out, httpx.Response) or out.status_code == 200) for out in outcomes)
    [row] = await db.db.query("SELECT time_text AS time, plan FROM chat_group_details")
    assert row["time"].replace("Time ", "") == row["plan"].replace("Plan ", "")


async def test_largest_note_and_description_echo_exactly(api: httpx.AsyncClient) -> None:
    w = await _world()
    thread_id = await _thread(api, w["coach"], w["session_id"])
    shown = await _details(api, w["maya"], thread_id)
    big_note = "n" * 500
    big_desc = "d" * 4000
    saved = await _save(api, w["coach"], thread_id, _over(shown, place={"name": "Riverside Courts", "note": big_note}, description=big_desc))
    assert saved.json() == {"changed": True}
    seen = await _details(api, w["maya"], thread_id)
    assert seen["place"]["note"] == big_note
    assert seen["description"] == big_desc
    assert (await _save(api, w["coach"], thread_id, _over(seen, time="Sundays 10:00 AM"))).json() == {"changed": True}
    kept = await _details(api, w["maya"], thread_id)
    assert kept["place"]["note"] == big_note
    assert kept["description"] == big_desc


async def test_whitespace_published_description_keeps_clear(api: httpx.AsyncClient) -> None:
    w = await _world()
    thread_id = await _thread(api, w["coach"], w["session_id"])
    shown = await _details(api, w["maya"], thread_id)
    assert (await _save(api, w["coach"], thread_id, _over(shown, description=None, plan=None))).json() == {"changed": True}
    await db.db.query("UPDATE offerings SET description = '   ' WHERE id = $1", [w["offering"]["offering"]["id"]])
    assert (await _details(api, w["maya"], thread_id))["description"] is None
    assert (await _save(api, w["coach"], thread_id, _over(shown, description="   ", plan=None))).json() == {"changed": False}
