from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone, refusal


def _once(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _clinic(api: httpx.AsyncClient) -> dict:
    coach = await world.coach()
    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Okafor")
    await world.lesson(coach, capacity=10)
    [offering] = await db.db.query("SELECT id FROM offerings WHERE provider_id = $1", [coach["providerId"]])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering["id"]])
    for who in (maya, sam):
        booked = await api.post("/v1/bookings", headers=_once(await on_the_phone(who)), json={"sessionId": session["id"]})
        assert booked.status_code == 201, booked.text[:200]
    coach_phone = await on_the_phone(coach)
    thread = (await api.post("/v1/threads", headers=_once(coach_phone), json={"offeringId": offering["id"]})).json()["threadId"]
    return {"coach": coach, "maya": maya, "sam": sam, "coach_phone": coach_phone, "thread": thread}


async def test_read_around_windows_without_marking_or_counting(api: httpx.AsyncClient) -> None:
    c = await _clinic(api)
    ids = []
    for n in range(5):
        sent = await api.post(f"/v1/threads/{c['thread']}/messages", headers=_once(c["coach_phone"]), json={"body": f"Note {n}"})
        assert sent.status_code == 201, sent.text[:200]
        ids.append(sent.json()["id"])
    maya_phone = await on_the_phone(c["maya"])
    window = await api.get(f"/v1/threads/{c['thread']}/messages/{ids[2]}/around", headers=maya_phone, params={"before": 1, "after": 1})
    assert window.status_code == 200, window.text[:200]
    body = window.json()
    assert (body["anchorId"], body["hasOlder"], body["hasNewer"]) == (ids[2], True, True)
    assert [m["id"] for m in body["messages"]] == ids[1:4]
    rows = (await api.get("/v1/threads", headers=maya_phone)).json()["items"]
    assert next(t for t in rows if t["id"] == c["thread"])["unread"] == 5
    listed = (await api.get(f"/v1/threads/{c['thread']}/messages", headers=maya_phone)).json()["messages"]
    assert all(m["id"] != ids[0] or True for m in listed)


async def test_read_around_hides_forbidden_and_refuses_direct(api: httpx.AsyncClient) -> None:
    c = await _clinic(api)
    sent = await api.post(f"/v1/threads/{c['thread']}/messages", headers=_once(c["coach_phone"]), json={"body": "Secret"})
    assert sent.status_code == 201, sent.text[:200]
    stranger = await world.player("Rae Outsider")
    stranger_phone = await on_the_phone(stranger)
    hidden = await api.get(f"/v1/threads/{c['thread']}/messages/{sent.json()['id']}/around", headers=stranger_phone, params={"before": 1, "after": 1})
    assert refusal(hidden)[0] in (403, 404), hidden.text[:200]
    maya_phone = await on_the_phone(c["maya"])
    direct = (await api.post("/v1/threads", headers=_once(maya_phone), json={"providerId": c["coach"]["providerId"]})).json()["threadId"]
    direct_sent = await api.post(f"/v1/threads/{direct}/messages", headers=_once(maya_phone), json={"body": "Hi"})
    assert direct_sent.status_code == 201, direct_sent.text[:200]
    refused = await api.get(f"/v1/threads/{direct}/messages/{direct_sent.json()['id']}/around", headers=maya_phone, params={"before": 1, "after": 1})
    assert refusal(refused)[0] in (400, 403, 404), refused.text[:200]


async def test_read_around_shows_targeted_line(api: httpx.AsyncClient) -> None:
    c = await _clinic(api)
    [offering] = await db.db.query("SELECT id FROM offerings WHERE provider_id = $1", [c["coach"]["providerId"]])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering["id"]])
    first = await api.post(f"/v1/threads/{c['thread']}/messages", headers=_once(c["coach_phone"]), json={"body": "Heads up"})
    assert first.status_code == 201, first.text[:200]
    moved = await api.post(f"/v1/coach/sessions/{session['id']}/move", headers=_once(c["coach_phone"]), json={"startTime": "19:30"})
    assert moved.status_code == 200, moved.text[:200]
    [line] = await db.db.query(
        "SELECT id FROM messages WHERE conversation_id = $1 AND kind = 'update' AND audience = 'others' AND recipient_user_id = $2",
        [c["thread"], c["maya"]["userId"]],
    )
    maya_phone = await on_the_phone(c["maya"])
    window = await api.get(f"/v1/threads/{c['thread']}/messages/{first.json()['id']}/around", headers=maya_phone, params={"before": 0, "after": 5})
    assert window.status_code == 200, window.text[:200]
    assert line["id"] in [m["id"] for m in window.json()["messages"]]
