from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


def _once(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _camp_world(api: httpx.AsyncClient) -> dict:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Okafor")
    made = await world.camp(coach, audience="adults")
    event_id = made["event"]["id"]
    maya_reg = await world.registered(maya, made)
    return {"coach": coach, "maya": maya, "sam": sam, "made": made, "event_id": event_id, "maya_reg": maya_reg}


async def test_camp_signup_opens_same_family_chat(api: httpx.AsyncClient) -> None:
    w = await _camp_world(api)
    maya_phone = await on_the_phone(w["maya"])
    reg_id = w["maya_reg"]["registration"]["id"]
    from_reg = await api.post("/v1/threads", headers=_once(await on_the_phone(w["coach"])), json={"registrationId": reg_id})
    assert from_reg.status_code == 201, from_reg.text[:200]
    from_direct = await api.post("/v1/threads", headers=_once(maya_phone), json={"providerId": w["coach"]["providerId"]})
    assert from_direct.status_code == 201, from_direct.text[:200]
    assert from_reg.json()["threadId"] == from_direct.json()["threadId"]


async def test_cancelled_camp_keeps_families_reachable(api: httpx.AsyncClient) -> None:
    w = await _camp_world(api)
    coach_phone = await on_the_phone(w["coach"])
    started = await api.post("/v1/threads", headers=_once(coach_phone), json={"eventId": w["event_id"]})
    assert started.status_code == 201, started.text[:200]
    thread_id = started.json()["threadId"]
    cancelled = await api.post(f"/v1/host/events/{w['event_id']}/cancel", headers=_once(coach_phone), json={"reason": "Rain all week"})
    assert cancelled.status_code in (200, 201, 204), cancelled.text[:200]
    sent = await api.post(f"/v1/threads/{thread_id}/messages", headers=_once(coach_phone), json={"body": "Refunds are on the way"})
    assert sent.status_code == 201, sent.text[:200]
    read = await api.get(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(w["maya"]))
    assert read.status_code == 200, read.text[:200]
    assert [m["body"] for m in read.json()["messages"] if m.get("kind", "text") == "text"] == ["Refunds are on the way"]


async def test_camp_group_only_confirmed_families(api: httpx.AsyncClient) -> None:
    w = await _camp_world(api)
    sam_reg = await world.registered(w["sam"], w["made"])
    await db.db.query("UPDATE event_registrations SET status = 'waitlisted' WHERE id = $1", [sam_reg["registration"]["id"]])
    started = await api.post("/v1/threads", headers=_once(await on_the_phone(w["coach"])), json={"eventId": w["event_id"]})
    assert started.status_code == 201, started.text[:200]
    members = await api.get(f"/v1/threads/{started.json()['threadId']}/members", headers=await on_the_phone(w["coach"]))
    assert members.status_code == 200, members.text[:200]
    labels = [m["label"] for m in members.json()["members"]]
    assert any("Maya Chen" in label for label in labels)
    assert all("Sam Okafor" not in label for label in labels)


async def test_book_draft_prefills_players_and_time(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    emma = await world.player("Emma Stone")
    coach_phone = await on_the_phone(coach)
    [code_row] = await db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [coach["providerId"]])
    joined = await api.post("/v1/me/coaches", headers=_once(await on_the_phone(emma)), json={"code": code_row["code"], "playerId": emma["playerId"]})
    assert joined.status_code in (200, 201), joined.text[:200]
    thread = (await api.post("/v1/threads", headers=_once(await on_the_phone(emma)), json={"providerId": coach["providerId"]})).json()["threadId"]
    sent = await api.post(f"/v1/threads/{thread}/messages", headers=_once(await on_the_phone(emma)), json={"body": "can we do tomorrow at 9?"})
    assert sent.status_code == 201, sent.text[:200]
    draft = await api.get(f"/v1/coach/threads/{thread}/booking-draft", headers=coach_phone)
    assert draft.status_code == 200, draft.text[:200]
    body = draft.json()
    assert body["players"] == [{"playerId": emma["playerId"], "name": "Emma Stone"}]
    assert body["startTime"] == "09:00"


async def test_cancelled_camp_day_posts_one_line_per_registered(api: httpx.AsyncClient) -> None:
    w = await _camp_world(api)
    coach_phone = await on_the_phone(w["coach"])
    started = await api.post("/v1/threads", headers=_once(coach_phone), json={"eventId": w["event_id"]})
    assert started.status_code == 201, started.text[:200]
    thread_id = started.json()["threadId"]
    [day] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at LIMIT 1", [w["event_id"]])
    cancelled = await api.post(f"/v1/host/events/{w['event_id']}/days/{day['id']}/cancel", headers=_once(coach_phone), json={"reasonKey": "weather"})
    assert cancelled.status_code == 200, cancelled.text[:200]
    rows = await db.db.query("SELECT audience, recipient_user_id AS recipient, body FROM messages WHERE conversation_id = $1 AND kind = 'update'", [thread_id])
    want = sorted([("coach", None), ("others", w["maya"]["userId"])])
    assert sorted((r["audience"], r["recipient"]) for r in rows) == want
    assert all(r["body"] for r in rows)
    assert all("Noah" not in r["body"] and "reason" not in r["body"].lower() for r in rows)
