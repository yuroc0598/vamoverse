import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone, refusal


async def _clinic(coach: dict) -> dict:
    return await world.lesson(coach, kind="group", title="3.5 Doubles Clinic", capacity=4, startTime="18:00")


async def _start(api: httpx.AsyncClient, viewer: dict, body: dict) -> httpx.Response:
    return await api.post("/v1/threads", headers=await on_the_phone(viewer), json=body)


async def test_offering_start_opens_same_thread_for_family_and_coach(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Coach Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    maya = await world.player("Maya Chen")
    stranger = await world.player("Rae Outsider")
    clinic = await _clinic(coach)
    [session_id] = [row["id"] for row in await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [clinic["offering"]["id"]])]
    await world.booked(maya, session_id)
    mine = await _start(api, maya, {"offeringId": clinic["offering"]["id"]})
    assert mine.status_code in (200, 201), mine.text[:200]
    assert isinstance(mine.json()["threadId"], str)
    again = await _start(api, maya, {"offeringId": clinic["offering"]["id"]})
    assert again.json()["threadId"] == mine.json()["threadId"]
    coach_view = await _start(api, coach, {"offeringId": clinic["offering"]["id"]})
    assert coach_view.json()["threadId"] == mine.json()["threadId"]
    assert refusal(await _start(api, stranger, {"offeringId": clinic["offering"]["id"]}))[0] == 404
    private = await world.lesson(coach, kind="private", title="Private", capacity=1, startTime="09:00")
    assert refusal(await _start(api, maya, {"offeringId": private["offering"]["id"]}))[0] == 404


async def test_offering_start_refuses_blocked_cancelled_and_waitlisted(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Coach Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    clinic = await _clinic(coach)
    [session_id] = [row["id"] for row in await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [clinic["offering"]["id"]])]
    maya = await world.player("Maya Chen")
    await world.booked(maya, session_id)
    await db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [coach["providerId"], maya["userId"]])
    assert refusal(await _start(api, maya, {"offeringId": clinic["offering"]["id"]}))[0] == 404
    await db.db.query("DELETE FROM provider_blocks WHERE provider_id = $1 AND user_id = $2", [coach["providerId"], maya["userId"]])
    await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE session_id = $1 AND booked_by_user_id = $2", [session_id, maya["userId"]])
    assert refusal(await _start(api, maya, {"offeringId": clinic["offering"]["id"]}))[0] == 404
    tiny = await world.lesson(coach, kind="group", title="Tiny Group", capacity=1, startTime="18:00")
    [tiny_session] = [row["id"] for row in await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [tiny["offering"]["id"]])]
    first = await world.player("First Player")
    await world.booked(first, tiny_session)
    waiting = await world.player("Wendy Wait")
    made = await world.booked(waiting, tiny_session)
    assert made["booking"]["status"] == "waitlisted"
    assert refusal(await _start(api, waiting, {"offeringId": tiny["offering"]["id"]}))[0] == 404


async def test_junior_parent_opens_and_left_member_stays_out(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Coach Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    juniors = await world.lesson(coach, kind="group", title="Junior Group", capacity=4, audience="juniors", startTime="18:00")
    [junior_session] = [row["id"] for row in await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [juniors["offering"]["id"]])]
    dave = await world.player("Dave Kim")
    kid = await world.junior(dave, "Noah Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    await world.booked(dave, junior_session, playerIds=[kid["id"]])
    mine = await _start(api, dave, {"offeringId": juniors["offering"]["id"]})
    assert isinstance(mine.json()["threadId"], str)
    seen = await api.get(f"/v1/threads/{mine.json()['threadId']}/messages", headers=await on_the_phone(dave))
    assert isinstance(seen.json()["messages"], list)
    clinic = await world.lesson(coach, kind="group", title="3.5 Doubles Clinic", capacity=4, startTime="19:00")
    [session_id] = [row["id"] for row in await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [clinic["offering"]["id"]])]
    maya = await world.player("Maya Chen")
    await world.booked(maya, session_id)
    opened = await _start(api, maya, {"offeringId": clinic["offering"]["id"]})
    thread_id = opened.json()["threadId"]
    await db.db.query(
        "UPDATE conversation_members SET left_at = now(), left_by_sync = false WHERE conversation_id = $1 AND user_id = $2",
        [thread_id, maya["userId"]],
    )
    again = await _start(api, maya, {"offeringId": clinic["offering"]["id"]})
    assert again.json()["threadId"] == thread_id
    assert refusal(await api.get(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(maya)))[0] == 404
