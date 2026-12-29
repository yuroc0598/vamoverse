import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people


async def test_withdrawn_invite_degrades_and_refuses_late_accept(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    made = await world.lesson(teacher, kind="group", title="Clinic", capacity=4, audience="all")
    session = await people.session_id(made["offering"]["id"])
    maya = await world.player("Maya Chen")
    [row] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    joined = await api.post("/v1/me/coaches", headers=await on_the_phone(maya), json={"code": row["code"]})
    assert joined.status_code in (200, 201), joined.text[:300]
    opened = await api.post("/v1/threads", headers=await on_the_phone(maya), json={"userId": teacher["userId"]})
    assert opened.status_code == 201, opened.text[:300]
    invited = await api.post(f"/v1/coach/sessions/{session}/invites", headers=coach, json={"playerId": await people.player_id(maya["userId"])})
    assert invited.status_code == 201, invited.text[:300]
    cancelled = await api.post(f"/v1/bookings/{invited.json()['bookingId']}/cancel", headers=coach, json={})
    assert cancelled.status_code == 200, cancelled.text[:300]
    assert cancelled.json()["message"] == "Invite cancelled."
    thread = opened.json()["threadId"]
    read = await api.get(f"/v1/threads/{thread}/messages", headers=await on_the_phone(maya))
    assert read.status_code == 200, read.text[:300]
    invites = [m["update"] for m in read.json()["messages"] if (m.get("update") or {}).get("kind") == "invite"]
    assert len(invites) > 0
    assert invites[-1]["inviteState"] == "cancelled" and invites[-1]["secondAction"] is None
    late = await api.post(f"/v1/bookings/{invited.json()['bookingId']}/accept-invite", headers=await on_the_phone(maya), json={})
    assert late.status_code == 409, late.text[:300]
    assert late.json()["error"]["message"] == "Alex cancelled this invite. Nothing was booked or charged."
