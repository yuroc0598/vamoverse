from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


def _once(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _mixed_world(api: httpx.AsyncClient) -> dict:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Okafor")
    dana = await world.player("Dana Cruz")
    kid = await world.junior(dana, "Leo Cruz", 2014)
    await db.db.query("UPDATE players SET ntrp = 3.0 WHERE id = $1", [kid["id"]])
    await world.lesson(coach, title="Clinic", audience="all", capacity=10)
    [offering] = await db.db.query("SELECT id FROM offerings WHERE provider_id = $1", [coach["providerId"]])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering["id"]])
    for who, players in ((maya, None), (sam, None), (dana, [kid["id"]])):
        payload: dict = {"sessionId": session["id"]}
        if players:
            payload["playerIds"] = players
        booked = await api.post("/v1/bookings", headers=_once(await on_the_phone(who)), json=payload)
        assert booked.status_code == 201, booked.text[:200]
    coach_phone = await on_the_phone(coach)
    thread = (await api.post("/v1/threads", headers=_once(coach_phone), json={"offeringId": offering["id"]})).json()["threadId"]
    for who, text in ((coach, "Welcome"), (maya, "Hi from Maya"), (sam, "Hi from Sam"), (dana, "Hi from Dana")):
        sent = await api.post(f"/v1/threads/{thread}/messages", headers=_once(await on_the_phone(who)), json={"body": text})
        assert sent.status_code == 201, sent.text[:200]
    return {"coach": coach, "maya": maya, "sam": sam, "dana": dana, "kid": kid, "coach_phone": coach_phone, "thread": thread}


async def _texts(api: httpx.AsyncClient, phone: dict, thread_id: str) -> list[dict]:
    read = await api.get(f"/v1/threads/{thread_id}/messages", headers=phone)
    assert read.status_code == 200, read.text[:200]
    return [m for m in read.json()["messages"] if m.get("kind", "text") == "text"]


async def test_coach_sees_real_identities_with_targets(api: httpx.AsyncClient) -> None:
    w = await _mixed_world(api)
    rows = await _texts(api, w["coach_phone"], w["thread"])
    by_body = {m["body"]: m for m in rows}
    assert by_body["Welcome"]["senderShownAs"] == "real"
    assert by_body["Welcome"]["senderProfile"]["type"] == "provider"
    assert by_body["Hi from Maya"]["senderShownAs"] == "real"
    assert by_body["Hi from Maya"]["senderProfile"] == {"type": "person", "playerId": w["maya"]["playerId"]}
    assert by_body["Hi from Dana"]["senderProfile"] == {"type": "account", "userId": w["dana"]["userId"]}
    members = await api.get(f"/v1/threads/{w['thread']}/members", headers=w["coach_phone"])
    assert members.status_code == 200, members.text[:200]
    labels = {m["label"]: m for m in members.json()["members"]}
    assert labels["Dana Cruz"]["profile"] == {"type": "account", "userId": w["dana"]["userId"]}
    assert labels["Maya Chen"]["profile"] == {"type": "person", "playerId": w["maya"]["playerId"]}
    person_ids = [
        *(m["senderProfile"]["playerId"] for m in rows if (m.get("senderProfile") or {}).get("type") == "person"),
        *(m["profile"]["playerId"] for m in members.json()["members"] if (m.get("profile") or {}).get("type") == "person"),
    ]
    assert w["kid"]["id"] not in person_ids
    assert person_ids != []


async def test_member_sees_coach_page_opted_in_real_others_alias(api: httpx.AsyncClient) -> None:
    w = await _mixed_world(api)
    maya_phone = await on_the_phone(w["maya"])
    sam_phone = await on_the_phone(w["sam"])
    shown = await api.put(f"/v1/threads/{w['thread']}/show-name", headers=sam_phone, json={"show": True})
    assert shown.status_code == 200, shown.text[:200]
    rows = await _texts(api, maya_phone, w["thread"])
    by_body = {m["body"]: m for m in rows}
    assert by_body["Welcome"]["senderShownAs"] == "real"
    assert by_body["Welcome"]["senderProfile"]["type"] == "provider"
    assert by_body["Hi from Sam"]["senderShownAs"] == "real"
    assert by_body["Hi from Sam"]["senderProfile"] == {"type": "account", "userId": w["sam"]["userId"]}
    assert by_body["Hi from Dana"]["senderShownAs"] == "alias"
    assert by_body["Hi from Dana"]["senderProfile"] is None
    blob = str(rows)
    assert "Dana Cruz" not in blob and "Leo Cruz" not in blob
    assert w["dana"]["userId"] not in blob and w["kid"]["id"] not in blob


async def test_emitted_targets_open_for_their_viewer(api: httpx.AsyncClient) -> None:
    w = await _mixed_world(api)
    rows = await _texts(api, w["coach_phone"], w["thread"])
    people = [m["senderProfile"] for m in rows if (m.get("senderProfile") or {}).get("type") == "person"]
    assert len(people) >= 1
    for target in people:
        person = await api.get(f"/v1/coach/clients/{target['playerId']}", headers=w["coach_phone"])
        assert person.status_code == 200, person.text[:200]
    providers = [m["senderProfile"] for m in rows if (m.get("senderProfile") or {}).get("type") == "provider"]
    assert providers != []
    [slug_row] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [w["coach"]["providerId"]])
    for target in providers:
        page = await api.get(f"/v1/coaches/{target['slug']}/schedule", headers=w["coach_phone"])
        assert page.status_code == 200, page.text[:200]
    assert providers[0]["slug"] == slug_row["slug"]
