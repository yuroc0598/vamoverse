import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone


async def _clinic(api: httpx.AsyncClient) -> dict:
    coach = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    dave = await world.player("Dave Chen")
    await world.player("Maya Lopez")
    await world.lesson(coach, title="Doubles Clinic", audience="all", capacity=8)
    [offering] = await _db.db.query("SELECT id FROM offerings WHERE provider_id = $1 ORDER BY created_at DESC LIMIT 1", [coach["providerId"]])
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering["id"]])
    booked = await api.post("/v1/bookings", headers=await on_the_phone(dave), json={"sessionId": session["id"]})
    assert booked.status_code == 201, booked.text[:200]
    opened = await api.post("/v1/threads", headers=await on_the_phone(coach), json={"offeringId": offering["id"]})
    assert opened.status_code in (200, 201), opened.text[:200]
    announced = await api.put(f"/v1/threads/{opened.json()['threadId']}/mode", headers=await on_the_phone(coach), json={"mode": "announcement"})
    assert announced.status_code == 200, announced.text[:200]
    return {"coach": coach, "dave": dave, "threadId": opened.json()["threadId"], "bookingId": booked.json()["booking"]["id"]}


async def test_announcement_offers_private_reply_and_start_accepts(api: httpx.AsyncClient) -> None:
    w = await _clinic(api)
    seen = await api.get(f"/v1/threads/{w['threadId']}/messages", headers=await on_the_phone(w["dave"]))
    assert seen.status_code == 200, seen.text[:200]
    thread = seen.json()["thread"]
    assert thread["title"] == "Doubles Clinic"
    assert thread["cantSend"] == "Only Alex Rivera can post here. Your reply goes to them privately."
    assert thread["replyPrivately"] == {"providerId": w["coach"]["providerId"], "connected": True, "coach": "Alex Rivera"}
    opened = await api.post("/v1/threads", headers=await on_the_phone(w["dave"]), json={"providerId": w["coach"]["providerId"]})
    assert opened.status_code in (200, 201), opened.text[:200]


async def test_host_and_open_chat_offer_no_private_reply(api: httpx.AsyncClient) -> None:
    w = await _clinic(api)
    host = await api.get(f"/v1/threads/{w['threadId']}/messages", headers=await on_the_phone(w["coach"]))
    assert host.status_code == 200, host.text[:200]
    assert host.json()["thread"]["cantSend"] is None
    assert host.json()["thread"]["replyPrivately"] is None
    opened = await api.put(f"/v1/threads/{w['threadId']}/mode", headers=await on_the_phone(w["coach"]), json={"mode": "chat"})
    assert opened.status_code == 200, opened.text[:200]
    plain = await api.get(f"/v1/threads/{w['threadId']}/messages", headers=await on_the_phone(w["dave"]))
    assert plain.status_code == 200, plain.text[:200]
    assert plain.json()["thread"]["cantSend"] is None
    assert plain.json()["thread"]["replyPrivately"] is None


async def test_booked_parent_keeps_reply_and_start_without_connection(api: httpx.AsyncClient) -> None:
    w = await _clinic(api)
    await _db.db.query(
        "DELETE FROM connections WHERE (user_a = $1 AND user_b = $2) OR (user_a = $2 AND user_b = $1)", [w["coach"]["userId"], w["dave"]["userId"]]
    )
    seen = await api.get(f"/v1/threads/{w['threadId']}/messages", headers=await on_the_phone(w["dave"]))
    assert seen.status_code == 200, seen.text[:200]
    assert seen.json()["thread"]["cantSend"] == "Only Alex Rivera can post here. Your reply goes to them privately."
    assert seen.json()["thread"]["replyPrivately"] == {"providerId": w["coach"]["providerId"], "connected": True, "coach": "Alex Rivera"}
    opened = await api.post("/v1/threads", headers=await on_the_phone(w["dave"]), json={"providerId": w["coach"]["providerId"]})
    assert opened.status_code in (200, 201), opened.text[:200]


async def test_parent_blocking_coach_hides_reply_and_start(api: httpx.AsyncClient) -> None:
    w = await _clinic(api)
    await _db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [w["dave"]["userId"], w["coach"]["userId"]])
    seen = await api.get(f"/v1/threads/{w['threadId']}/messages", headers=await on_the_phone(w["dave"]))
    assert seen.status_code == 200, seen.text[:200]
    assert seen.json()["thread"]["replyPrivately"] is None
    refused = await api.post("/v1/threads", headers=await on_the_phone(w["dave"]), json={"providerId": w["coach"]["providerId"]})
    assert refused.status_code == 403, refused.text[:200]
    assert refused.json()["error"]["code"] == "forbidden"


async def test_removed_client_loses_thread_and_start_names_rebooking(api: httpx.AsyncClient) -> None:
    w = await _clinic(api)
    [player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [w["dave"]["userId"]])
    archived = await api.patch(f"/v1/coach/clients/{player['id']}", headers=await on_the_phone(w["coach"]), json={"status": "archived"})
    assert archived.status_code == 204, archived.text[:200]
    cancelled = await api.post(f"/v1/bookings/{w['bookingId']}/cancel", headers=await on_the_phone(w["dave"]), json={})
    assert cancelled.status_code in (200, 201, 204), cancelled.text[:200]
    missing = await api.get(f"/v1/threads/{w['threadId']}/messages", headers=await on_the_phone(w["dave"]))
    assert missing.status_code == 404, missing.text[:200]
    refused = await api.post("/v1/threads", headers=await on_the_phone(w["dave"]), json={"providerId": w["coach"]["providerId"]})
    assert refused.status_code == 403, refused.text[:200]
    assert refused.json()["error"]["message"] == "You can message Alex Rivera again once you book with them."


async def test_coach_blocking_parent_keeps_group_but_hides_start(api: httpx.AsyncClient) -> None:
    w = await _clinic(api)
    direct = await api.post("/v1/threads", headers=await on_the_phone(w["dave"]), json={"providerId": w["coach"]["providerId"]})
    assert direct.status_code in (200, 201), direct.text[:200]
    blocked = await api.put(f"/v1/threads/{direct.json()['threadId']}/block", headers=await on_the_phone(w["coach"]), json={})
    assert blocked.status_code == 204, blocked.text[:200]
    stayed = await api.get(f"/v1/threads/{w['threadId']}/messages", headers=await on_the_phone(w["dave"]))
    assert stayed.status_code == 200, stayed.text[:200]
    refused = await api.post("/v1/threads", headers=await on_the_phone(w["dave"]), json={"providerId": w["coach"]["providerId"]})
    assert refused.status_code == 403, refused.text[:200]
    assert refused.json()["error"]["message"] == "This isn’t available right now."
    assert refused.json()["error"]["details"]["reason"] == "blocked_pair"
