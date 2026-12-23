import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal


async def test_junior_without_consent_cannot_be_booked(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(teacher, kind="group", capacity=4, priceCents=5000, methods=["cash"], audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    parent = await world.player("Pat Parent")
    junior = await world.junior(parent, "Kid One", 2015)
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    await _db.db.query("DELETE FROM guardian_consents WHERE player_id = $1", [junior["id"]])
    denied = await api.post(
        "/v1/bookings", headers=await on_the_phone(parent), json={"sessionId": session["id"], "playerIds": [junior["id"]], "method": "cash"}
    )
    assert refusal(denied)[0] == 403, denied.text[:200]
