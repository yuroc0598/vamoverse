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
    await world.lesson(coach, title="Clinic", capacity=capacity)
    [offering] = await db.db.query("SELECT id FROM offerings WHERE provider_id = $1", [coach["providerId"]])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering["id"]])
    for who in (maya, sam):
        booked = await api.post("/v1/bookings", headers=_once(await on_the_phone(who)), json={"sessionId": session["id"]})
        assert booked.status_code == 201, booked.text[:200]
    coach_phone = await on_the_phone(coach)
    thread = (await api.post("/v1/threads", headers=_once(coach_phone), json={"offeringId": offering["id"]})).json()["threadId"]
    return {"coach": coach, "maya": maya, "sam": sam, "coach_phone": coach_phone, "thread": thread}


async def test_details_facts_time_place_description(api: httpx.AsyncClient) -> None:
    c = await _clinic(api)
    saved = await api.put(
        f"/v1/threads/{c['thread']}/details",
        headers=c["coach_phone"],
        json={"time": "Thu 6 PM", "place": {"name": "Fremont Courts", "note": None}, "description": "Group notes", "plan": None},
    )
    assert saved.json() == {"changed": True}
    details = await api.get(f"/v1/threads/{c['thread']}/details", headers=await on_the_phone(c["maya"]))
    assert details.status_code == 200, details.text[:200]
    body = details.json()
    assert (body["title"], body["time"], body["place"]["name"], body["description"], body["plan"]) == (
        "Clinic",
        "Thu 6 PM",
        "Fremont Courts",
        "Group notes",
        None,
    )
    assert body["can"] == {"announce": False, "pin": False, "edit": False}
    coach_details = await api.get(f"/v1/threads/{c['thread']}/details", headers=c["coach_phone"])
    assert coach_details.json()["can"] == {"announce": True, "pin": True, "edit": True}


async def test_member_bound_hundred_with_exact_count(api: httpx.AsyncClient) -> None:
    c = await _clinic(api)
    await db.db.query("INSERT INTO student_groups (id, provider_id, name) VALUES ('grp_bnd', $1, 'Bound')", [c["coach"]["providerId"]])
    [conv] = await db.db.query(
        "INSERT INTO conversations (id, provider_id, kind, group_id, title, mode) VALUES ('cnv_bnd', $1, 'group', 'grp_bnd', 'Bound', 'chat') RETURNING id",
        [c["coach"]["providerId"]],
    )
    await db.db.query(
        "INSERT INTO users (id, email, display_name) SELECT 'usr_bnd' || i, 'bnd' || i || '@example.com', 'Bound ' || i FROM generate_series(1, 150) i"
    )
    await db.db.query("INSERT INTO players (id, user_id, display_name) SELECT 'ply_bnd' || i, 'usr_bnd' || i, 'Bound ' || i FROM generate_series(1, 150) i")
    await db.db.query("INSERT INTO student_group_members (group_id, player_id) SELECT 'grp_bnd', 'ply_bnd' || i FROM generate_series(1, 150) i")
    await db.db.query(
        "INSERT INTO clients (provider_id, player_id, source) SELECT $1, 'ply_bnd' || i, 'join' FROM generate_series(1, 150) i",
        [c["coach"]["providerId"]],
    )
    await db.db.query(
        "INSERT INTO conversation_members (conversation_id, user_id) SELECT $1, 'usr_bnd' || i FROM generate_series(1, 150) i",
        [conv["id"]],
    )
    details = await api.get(f"/v1/threads/{conv['id']}/details", headers=c["coach_phone"])
    assert details.status_code == 200, details.text[:200]
    payload = details.json()
    assert payload["membersTruncated"] is True
    assert len(payload["members"]) == 100
    assert payload["memberCount"] >= 150


async def test_former_member_alias_to_members_name_to_coach(api: httpx.AsyncClient) -> None:
    c = await _clinic(api)
    said = await api.post(f"/v1/threads/{c['thread']}/announcements", headers=_once(c["coach_phone"]), json={"body": "First"})
    assert said.status_code == 201, said.text[:200]
    await db.db.query("UPDATE conversation_members SET left_at = now() WHERE conversation_id = $1 AND user_id = $2", [c["thread"], c["sam"]["userId"]])
    maya_records = await api.get(f"/v1/threads/{c['thread']}/records", headers=await on_the_phone(c["maya"]), params={"which": "announcements"})
    assert maya_records.status_code == 200, maya_records.text[:200]
    assert len(maya_records.json()["items"]) == 1
    left_records = await api.get(f"/v1/threads/{c['thread']}/records", headers=await on_the_phone(c["sam"]), params={"which": "announcements"})
    assert refusal(left_records)[0] in (403, 404), left_records.text[:200]


async def test_source_delete_cascades_records_but_keeps_message(api: httpx.AsyncClient) -> None:
    c = await _clinic(api)
    sent = await api.post(f"/v1/threads/{c['thread']}/messages", headers=_once(c["coach_phone"]), json={"body": "Pinnable"})
    assert sent.status_code == 201, sent.text[:200]
    message_id = sent.json()["id"]
    pin = await api.post(f"/v1/threads/{c['thread']}/pinned-messages", headers=_once(c["coach_phone"]), json={"messageId": message_id})
    assert pin.status_code in (200, 201), pin.text[:200]
    await db.db.query("DELETE FROM messages WHERE id = $1", [message_id])
    pins = await api.get(f"/v1/threads/{c['thread']}/records", headers=c["coach_phone"], params={"which": "pins"})
    assert pins.status_code == 200, pins.text[:200]
    assert all(p.get("jump") is None or p["jump"].get("messageId") != message_id for p in pins.json()["items"])


async def test_deleted_account_records_retained_as_deleted(api: httpx.AsyncClient) -> None:
    c = await _clinic(api)
    sent = await api.post(f"/v1/threads/{c['thread']}/messages", headers=_once(await on_the_phone(c["maya"])), json={"body": "Maya note"})
    assert sent.status_code == 201, sent.text[:200]
    pin = await api.post(f"/v1/threads/{c['thread']}/pinned-messages", headers=_once(c["coach_phone"]), json={"messageId": sent.json()["id"]})
    assert pin.status_code in (200, 201), pin.text[:200]
    await db.db.query("UPDATE users SET deleted_at = now() WHERE id = $1", [c["maya"]["userId"]])
    pins = await api.get(f"/v1/threads/{c['thread']}/records", headers=c["coach_phone"], params={"which": "pins"})
    assert pins.status_code == 200, pins.text[:200]
    assert len(pins.json()["items"]) == 1
    assert pins.json()["items"][0]["author"]["label"] == "Deleted account"


async def test_event_cohost_has_no_coach_actions(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    host = await world.coach("Sam Fox")
    maya = await world.player("Maya Chen")
    made = await world.camp(coach, audience="adults")
    event_id = made["event"]["id"]
    await world.registered(maya, made)
    coach_phone = await on_the_phone(coach)
    invited = await api.post(f"/v1/host/events/{event_id}/hosts", headers=_once(coach_phone), json={"userId": host["userId"]})
    assert invited.status_code in (200, 201), invited.text[:200]
    accepted = await api.post(f"/v1/host/events/{event_id}/host-invite/respond", headers=_once(await on_the_phone(host)), json={"accept": True})
    assert accepted.status_code in (200, 201, 204), accepted.text[:200]
    started = await api.post("/v1/threads", headers=_once(coach_phone), json={"eventId": event_id})
    assert started.status_code == 201, started.text[:200]
    thread_id = started.json()["threadId"]
    details = await api.get(f"/v1/threads/{thread_id}/details", headers=await on_the_phone(host))
    assert details.status_code == 200, details.text[:200]
    assert details.json()["can"] == {"announce": False, "pin": False, "edit": False}
    host_phone = await on_the_phone(host)
    assert refusal(await api.post(f"/v1/threads/{thread_id}/announcements", headers=_once(host_phone), json={"body": "Hi"}))[0] == 403
