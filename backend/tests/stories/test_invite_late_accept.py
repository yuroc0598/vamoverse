import httpx

from app.core import db as _db
from app.domains.connections.service.connections import accept_request, request_connection
from tests import world
from tests.api.people import on_the_phone, refusal


async def test_late_accept_of_an_invite_is_refused(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    parent = await world.player("Pat Parent")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    asked = await request_connection(_db.db, parent, teacher["userId"], None)
    await accept_request(_db.db, teacher, asked["requestId"])
    [me] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    group = await world.lesson(teacher, kind="private", capacity=1, priceCents=4000, methods=["cash"], audience="all", forPlayerId=me["id"])
    [booking] = await _db.db.query(
        "SELECT id FROM bookings WHERE session_id IN (SELECT id FROM sessions WHERE offering_id = $1) AND status = 'invited'",
        [group["offering"]["id"]],
    )
    [session] = await _db.db.query("SELECT session_id AS id FROM bookings WHERE id = $1", [booking["id"]])
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session["id"]])
    late = await api.post(f"/v1/bookings/{booking['id']}/accept-invite", headers=await on_the_phone(parent), json={"allInSeries": False, "method": "cash"})
    assert refusal(late)[0] == 409, late.text[:200]
