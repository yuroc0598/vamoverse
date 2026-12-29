from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


def _once(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _clinic(api: httpx.AsyncClient) -> dict:
    coach = await world.coach()
    maya = await world.player("Maya Chen")
    await world.lesson(coach, capacity=10)
    [offering] = await db.db.query("SELECT id FROM offerings WHERE provider_id = $1", [coach["providerId"]])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering["id"]])
    booked = await api.post("/v1/bookings", headers=_once(await on_the_phone(maya)), json={"sessionId": session["id"]})
    assert booked.status_code == 201, booked.text[:200]
    coach_phone = await on_the_phone(coach)
    thread = (await api.post("/v1/threads", headers=_once(coach_phone), json={"offeringId": offering["id"]})).json()["threadId"]
    return {"coach": coach, "maya": maya, "coach_phone": coach_phone, "thread": thread}


async def test_announcement_flag_comes_from_record_only(api: httpx.AsyncClient) -> None:
    c = await _clinic(api)
    said = await api.post(f"/v1/threads/{c['thread']}/announcements", headers=_once(c["coach_phone"]), json={"body": "Practice at 6"})
    assert said.status_code == 201, said.text[:200]
    announced_id = said.json()["messageId"]
    plain = await api.post(f"/v1/threads/{c['thread']}/messages", headers=_once(c["coach_phone"]), json={"body": "[Announcement] plain talk"})
    assert plain.status_code == 201, plain.text[:200]
    assert plain.json().get("isAnnouncement") is not True
    maya_phone = await on_the_phone(c["maya"])
    read = await api.get(f"/v1/threads/{c['thread']}/messages", headers=maya_phone)
    assert read.status_code == 200, read.text[:200]
    rows = {m["id"]: m for m in read.json()["messages"]}
    assert rows[announced_id].get("isAnnouncement") is True
    assert rows[plain.json()["id"]].get("isAnnouncement", False) is not True
    window = await api.get(f"/v1/threads/{c['thread']}/messages/{announced_id}/around", headers=maya_phone, params={"before": 1, "after": 1})
    assert window.status_code == 200, window.text[:200]
    anchor = next(m for m in window.json()["messages"] if m["id"] == announced_id)
    assert anchor.get("isAnnouncement") is True


async def test_direct_messages_never_carry_announcement_flag(api: httpx.AsyncClient) -> None:
    c = await _clinic(api)
    maya_phone = await on_the_phone(c["maya"])
    direct = (await api.post("/v1/threads", headers=_once(maya_phone), json={"providerId": c["coach"]["providerId"]})).json()["threadId"]
    sent = await api.post(f"/v1/threads/{direct}/messages", headers=_once(maya_phone), json={"body": "Hi coach"})
    assert sent.status_code == 201, sent.text[:200]
    assert "isAnnouncement" not in sent.json()
    read = await api.get(f"/v1/threads/{direct}/messages", headers=c["coach_phone"])
    assert read.status_code == 200, read.text[:200]
    assert all("isAnnouncement" not in m for m in read.json()["messages"])
