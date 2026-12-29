from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


def _once(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _private(coach_name: str = "Alex Rivera", audience: str = "adults") -> tuple[dict, str]:
    coach = await world.coach(coach_name)
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    await world.lesson(coach, kind="private", capacity=1, title="Private", audience=audience)
    [offering] = await db.db.query("SELECT id FROM offerings WHERE provider_id = $1", [coach["providerId"]])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering["id"]])
    return coach, session["id"]


async def _thread(api: httpx.AsyncClient, viewer: dict, provider_id: str) -> str:
    opened = await api.post("/v1/threads", headers=_once(await on_the_phone(viewer)), json={"providerId": provider_id})
    assert opened.status_code == 201, opened.text[:200]
    return opened.json()["threadId"]


async def _systems(api: httpx.AsyncClient, viewer: dict, thread: str) -> list[dict]:
    read = await api.get(f"/v1/threads/{thread}/messages", headers=await on_the_phone(viewer))
    assert read.status_code == 200, read.text[:200]
    return [m for m in read.json()["messages"] if m.get("system")]


async def _booked_updates(api: httpx.AsyncClient, viewer: dict, thread: str) -> list[dict]:
    read = await api.get(f"/v1/threads/{thread}/messages", headers=await on_the_phone(viewer))
    assert read.status_code == 200, read.text[:200]
    return [m for m in read.json()["messages"] if m.get("kind") == "system" and (m.get("update") or {}).get("kind") == "booking_confirmed"]


async def test_self_booked_update_names_subject_and_coach_per_viewer(api: httpx.AsyncClient) -> None:
    coach, session_id = await _private()
    maya = await world.player("Maya Chen")
    booked = await api.post("/v1/bookings", headers=_once(await on_the_phone(maya)), json={"sessionId": session_id})
    assert booked.status_code == 201, booked.text[:200]
    thread = await _thread(api, maya, coach["providerId"])
    [line] = await _booked_updates(api, maya, thread)
    assert line["body"].startswith("You booked a private lesson with Alex for ")
    [coach_line] = await _booked_updates(api, coach, thread)
    assert coach_line["body"].startswith("Maya booked a private lesson for ")
    assert "Alex" in line["body"] and "Maya" in coach_line["body"]


async def test_coach_booked_update_names_both_viewers(api: httpx.AsyncClient) -> None:
    coach, session_id = await _private()
    sam = await world.coach("Sam Okafor")
    level = await api.put("/v1/me/level", headers=await on_the_phone(sam), json={"playsTennis": True, "level": {"utrSingles": 4.5}})
    assert level.status_code == 200, level.text[:200]
    booked = await api.post("/v1/bookings", headers=_once(await on_the_phone(sam)), json={"sessionId": session_id})
    assert booked.status_code == 201, booked.text[:200]
    thread = await _thread(api, sam, coach["providerId"])
    [line] = await _booked_updates(api, sam, thread)
    assert line["body"].startswith("You booked a private lesson with Alex for ")
    [coach_line] = await _booked_updates(api, coach, thread)
    assert coach_line["body"].startswith("Sam booked a private lesson for ")


async def test_joined_line_spans_joiner_and_coach_for_both_viewers(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    dave = await world.player("Dave Kim")
    [row] = await db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [coach["providerId"]])
    joined = await api.post("/v1/me/coaches", headers=_once(await on_the_phone(dave)), json={"code": row["code"]})
    assert joined.status_code == 201, joined.text[:200]
    thread = await _thread(api, dave, coach["providerId"])
    [line] = [m for m in await _systems(api, dave, thread) if m["system"] == {"kind": "joined"}]
    assert line["body"] == "Dave joined through Alex’s link"
    joiner = {"userId": dave["userId"], "start": 0, "length": 4, "name": "Dave"}
    coach_span = {"userId": coach["userId"], "start": line["body"].index("Alex"), "length": 4, "name": "Alex"}
    assert joiner in line["personSpans"]
    assert coach_span in line["personSpans"]
    [coach_line] = [m for m in await _systems(api, coach, thread) if m["id"] == line["id"]]
    assert coach_line["body"] == line["body"]
    assert coach_span in coach_line["personSpans"]


async def test_junior_booked_update_names_kid_and_coach(api: httpx.AsyncClient) -> None:
    coach, session_id = await _private(audience="juniors")
    dave = await world.player("Dave Kim")
    mia = await world.junior(dave, "Mia Kim", 2015)
    await db.db.query("UPDATE players SET ntrp = 3.0 WHERE id = $1", [mia["id"]])
    booked = await api.post("/v1/bookings", headers=_once(await on_the_phone(dave)), json={"sessionId": session_id, "playerIds": [mia["id"]]})
    assert booked.status_code == 201, booked.text[:200]
    [row] = await db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [coach["providerId"]])
    joined = await api.post("/v1/me/coaches", headers=_once(await on_the_phone(dave)), json={"code": row["code"], "playerId": mia["id"]})
    assert joined.status_code == 201, joined.text[:200]
    thread = await _thread(api, dave, coach["providerId"])
    [line] = await _booked_updates(api, dave, thread)
    assert line["body"].startswith("You booked Mia\u2019s private lesson with Alex for ")
    [coach_line] = await _booked_updates(api, coach, thread)
    assert coach_line["body"].startswith("Dave booked Mia\u2019s private lesson for ")
