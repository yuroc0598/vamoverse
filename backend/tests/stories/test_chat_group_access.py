from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone, refusal


def _once(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _clinic(api: httpx.AsyncClient, capacity: int = 10) -> dict:
    coach = await world.coach()
    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Okafor")
    await world.lesson(coach, capacity=capacity)
    [offering] = await db.db.query("SELECT id FROM offerings WHERE provider_id = $1", [coach["providerId"]])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering["id"]])
    for who in (maya, sam):
        booked = await api.post("/v1/bookings", headers=_once(await on_the_phone(who)), json={"sessionId": session["id"]})
        assert booked.status_code == 201, booked.text[:200]
    coach_phone = await on_the_phone(coach)
    thread = (await api.post("/v1/threads", headers=_once(coach_phone), json={"offeringId": offering["id"]})).json()["threadId"]
    return {"coach": coach, "maya": maya, "sam": sam, "coach_phone": coach_phone, "thread": thread, "offering": offering["id"]}


async def test_details_refuses_outsiders_left_and_blocked(api: httpx.AsyncClient) -> None:
    c = await _clinic(api)
    stranger = await world.player("Rae Outsider")
    stranger_phone = await on_the_phone(stranger)
    assert refusal(await api.get(f"/v1/threads/{c['thread']}/details", headers=stranger_phone))[0] in (403, 404)
    assert refusal(await api.get(f"/v1/threads/{c['thread']}/records", headers=stranger_phone, params={"which": "pins"}))[0] in (403, 404)
    maya_phone = await on_the_phone(c["maya"])
    direct = (await api.post("/v1/threads", headers=_once(maya_phone), json={"providerId": c["coach"]["providerId"]})).json()["threadId"]
    assert refusal(await api.get(f"/v1/threads/{direct}/details", headers=maya_phone))[0] in (400, 403, 404)
    await db.db.query("UPDATE conversation_members SET left_at = now() WHERE conversation_id = $1 AND user_id = $2", [c["thread"], c["maya"]["userId"]])
    assert refusal(await api.get(f"/v1/threads/{c['thread']}/details", headers=maya_phone))[0] in (403, 404)
    maya_direct = (await api.post("/v1/threads", headers=_once(maya_phone), json={"providerId": c["coach"]["providerId"]})).json()["threadId"]
    blocked = await api.put(f"/v1/threads/{maya_direct}/block", headers=c["coach_phone"], json={})
    assert blocked.status_code == 204, blocked.text[:200]
    assert refusal(await api.get(f"/v1/threads/{c['thread']}/details", headers=maya_phone))[0] in (403, 404)


async def test_ended_group_readable_with_actions_off(api: httpx.AsyncClient) -> None:
    c = await _clinic(api)
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '40 days', ends_at = now() - interval '40 days' + interval '1 hour'")
    maya_phone = await on_the_phone(c["maya"])
    details = await api.get(f"/v1/threads/{c['thread']}/details", headers=maya_phone)
    assert details.status_code == 200, details.text[:200]
    body = details.json()
    assert body["ended"] is True
    assert body["can"]["announce"] is False and body["can"]["pin"] is False and body["can"]["edit"] is False


async def test_late_join_reads_old_records(api: httpx.AsyncClient) -> None:
    c = await _clinic(api)
    said = await api.post(f"/v1/threads/{c['thread']}/announcements", headers=_once(c["coach_phone"]), json={"body": "First"})
    assert said.status_code == 201, said.text[:200]
    dana = await world.player("Dana Cruz")
    dana_phone = await on_the_phone(dana)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [c["offering"]])
    booked = await api.post("/v1/bookings", headers=_once(dana_phone), json={"sessionId": session["id"]})
    assert booked.status_code == 201, booked.text[:200]
    records = await api.get(f"/v1/threads/{c['thread']}/records", headers=dana_phone, params={"which": "announcements"})
    assert records.status_code == 200, records.text[:200]
    assert any("First" in a.get("text", "") for a in records.json()["items"])
