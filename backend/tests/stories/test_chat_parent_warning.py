from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


def _once(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _junior_world(api: httpx.AsyncClient) -> dict:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    await world.lesson(coach, title="Junior Group", audience="juniors", capacity=10)
    [offering] = await db.db.query("SELECT id FROM offerings WHERE provider_id = $1", [coach["providerId"]])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering["id"]])
    dave = await world.player("Dave Chen")
    kid = await world.junior(dave, "Mia Chen", 2014)
    await db.db.query("UPDATE players SET ntrp = 3.5 WHERE id = $1", [kid["id"]])
    booked = await api.post("/v1/bookings", headers=_once(await on_the_phone(dave)), json={"sessionId": session["id"], "playerIds": [kid["id"]]})
    assert booked.status_code == 201, booked.text[:200]
    coach_phone = await on_the_phone(coach)
    thread = (await api.post("/v1/threads", headers=_once(coach_phone), json={"offeringId": offering["id"]})).json()["threadId"]
    return {"coach": coach, "dave": dave, "coach_phone": coach_phone, "thread": thread}


async def test_parent_booking_warns_self_booking_does_not(api: httpx.AsyncClient) -> None:
    w = await _junior_world(api)
    members = await api.get(f"/v1/threads/{w['thread']}/members", headers=await on_the_phone(w["dave"]))
    assert members.status_code == 200, members.text[:200]
    assert members.json()["showNameParentWarning"] is True
    solo = await world.player("Solo Sam")
    solo_phone = await on_the_phone(solo)
    await world.lesson(w["coach"], title="Adult Group", audience="adults", capacity=10, startTime="09:00", allowOverlap=True)
    [adult] = await db.db.query("SELECT id FROM offerings WHERE provider_id = $1 AND title = 'Adult Group'", [w["coach"]["providerId"]])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [adult["id"]])
    booked = await api.post("/v1/bookings", headers=_once(solo_phone), json={"sessionId": session["id"]})
    assert booked.status_code == 201, booked.text[:200]
    coach = w["coach"]
    [adult] = await db.db.query("SELECT id FROM offerings WHERE provider_id = $1 AND title = 'Adult Group'", [coach["providerId"]])
    thread = (await api.post("/v1/threads", headers=_once(await on_the_phone(coach)), json={"offeringId": adult["id"]})).json()["threadId"]
    solo_members = await api.get(f"/v1/threads/{thread}/members", headers=solo_phone)
    assert solo_members.status_code == 200, solo_members.text[:200]
    assert solo_members.json()["showNameParentWarning"] is False


async def test_direct_chats_never_warn(api: httpx.AsyncClient) -> None:
    w = await _junior_world(api)
    dave_phone = await on_the_phone(w["dave"])
    direct = (await api.post("/v1/threads", headers=_once(dave_phone), json={"providerId": w["coach"]["providerId"]})).json()["threadId"]
    members = await api.get(f"/v1/threads/{direct}/members", headers=dave_phone)
    assert members.status_code == 200, members.text[:200]
    assert members.json()["showNameParentWarning"] is False
    coach_members = await api.get(f"/v1/threads/{direct}/members", headers=w["coach_phone"])
    assert coach_members.json()["showNameParentWarning"] is False
