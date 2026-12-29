from uuid import uuid4

import httpx

from app.core import db
from app.domains.chat.service.message_details import unread_count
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


async def test_legacy_mute_skips_push_and_badge(api: httpx.AsyncClient) -> None:
    c = await _clinic(api)
    sam_phone = await on_the_phone(c["sam"])
    muted = await api.put(f"/v1/threads/{c['thread']}/muted", headers=sam_phone, json={"muted": True})
    assert muted.json() == {"muted": True}
    await db.db.query(
        "UPDATE conversation_members SET last_read_at = now(), marked_unread = false WHERE user_id = ANY($1::text[])",
        [[c["sam"]["userId"], c["maya"]["userId"]]],
    )
    sent = await api.post(f"/v1/threads/{c['thread']}/messages", headers=_once(c["coach_phone"]), json={"body": "Hello all"})
    assert sent.status_code == 201, sent.text[:200]
    [sam_push] = await db.db.query("SELECT count(*) AS n FROM notifications WHERE user_id = $1 AND kind = 'message.new'", [c["sam"]["userId"]])
    [maya_push] = await db.db.query("SELECT count(*) AS n FROM notifications WHERE user_id = $1 AND kind = 'message.new'", [c["maya"]["userId"]])
    assert (sam_push["n"], maya_push["n"]) == (0, 1)
    assert await unread_count(db.db, c["sam"]["userId"]) == 0
    assert await unread_count(db.db, c["maya"]["userId"]) == 1
    unmuted = await api.put(f"/v1/threads/{c['thread']}/muted", headers=sam_phone, json={"muted": False})
    assert unmuted.json() == {"muted": False}


async def test_mentions_only_tier_counts_mentions_not_plain_sends(api: httpx.AsyncClient) -> None:
    c = await _clinic(api)
    sam_phone = await on_the_phone(c["sam"])
    tier = await api.patch(f"/v1/threads/{c['thread']}/notifications", headers=sam_phone, json={"tier": "mentions"})
    assert tier.status_code == 200, tier.text[:200]
    await db.db.query("UPDATE conversation_members SET last_read_at = now(), marked_unread = false WHERE user_id = $1", [c["sam"]["userId"]])
    plain = await api.post(f"/v1/threads/{c['thread']}/messages", headers=_once(c["coach_phone"]), json={"body": "Hello all"})
    assert plain.status_code == 201, plain.text[:200]
    assert await unread_count(db.db, c["sam"]["userId"]) == 0
    refs = (await api.get(f"/v1/threads/{c['thread']}/members", headers=c["coach_phone"])).json()["members"]
    sam_ref = next(r.get("mention", r.get("ref")) for r in refs if r["label"] == "Sam Okafor")
    ping = await api.post(
        f"/v1/threads/{c['thread']}/messages",
        headers=_once(c["coach_phone"]),
        json={"body": "Hi there", "mentions": [sam_ref]},
    )
    assert ping.status_code == 201, ping.text[:200]
    assert await unread_count(db.db, c["sam"]["userId"]) == 1


async def test_notify_pref_refused_for_direct_and_stranger(api: httpx.AsyncClient) -> None:
    c = await _clinic(api)
    maya_phone = await on_the_phone(c["maya"])
    direct = (await api.post("/v1/threads", headers=_once(maya_phone), json={"providerId": c["coach"]["providerId"]})).json()["threadId"]
    refused = await api.patch(f"/v1/threads/{direct}/notifications", headers=maya_phone, json={"tier": "mentions"})
    assert refusal(refused)[0] in (400, 403, 404), refused.text[:200]
    stranger = await world.player("Rae Outsider")
    stranger_phone = await on_the_phone(stranger)
    denied = await api.patch(f"/v1/threads/{c['thread']}/notifications", headers=stranger_phone, json={"tier": "mentions"})
    assert refusal(denied)[0] in (403, 404), denied.text[:200]


async def test_timed_mute_silences_then_returns_to_all(api: httpx.AsyncClient) -> None:

    c = await _clinic(api)
    maya_phone = await on_the_phone(c["maya"])
    muted = await api.patch(f"/v1/threads/{c['thread']}/notifications", headers=maya_phone, json={"mute": "1h"})
    assert muted.status_code == 200, muted.text[:200]
    await db.db.query("UPDATE conversation_members SET last_read_at = now(), marked_unread = false WHERE user_id = $1", [c["maya"]["userId"]])
    for body in ("First during the mute", "Second during the mute"):
        sent = await api.post(f"/v1/threads/{c['thread']}/messages", headers=_once(c["coach_phone"]), json={"body": body})
        assert sent.status_code == 201, sent.text[:200]
    [maya_push] = await db.db.query("SELECT count(*) AS n FROM notifications WHERE user_id = $1 AND kind = 'message.new'", [c["maya"]["userId"]])
    assert maya_push["n"] == 0
    assert await unread_count(db.db, c["maya"]["userId"]) == 0
    assert (await _row(api, maya_phone, c["thread"]))["muted"] is True
    [before] = await db.db.query("SELECT count(*) AS n FROM notifications")
    await db.db.query(
        "UPDATE conversation_members SET mute_until = now() - interval '1 second' WHERE conversation_id = $1 AND user_id = $2",
        [c["thread"], c["maya"]["userId"]],
    )
    row = await _row(api, maya_phone, c["thread"])
    assert (row["muted"], row["notifyTier"], row["muteUntil"]) == (False, "all", None)
    [after] = await db.db.query("SELECT count(*) AS n FROM notifications")
    assert after == before
    sent = await api.post(f"/v1/threads/{c['thread']}/messages", headers=_once(c["coach_phone"]), json={"body": "After expiry"})
    assert sent.status_code == 201, sent.text[:200]
    assert await unread_count(db.db, c["maya"]["userId"]) == 3


async def _row(api: httpx.AsyncClient, phone: dict, thread_id: str) -> dict:
    listed = await api.get("/v1/threads", headers=phone)
    assert listed.status_code == 200, listed.text[:200]
    return next(t for t in listed.json()["items"] if t["id"] == thread_id)
