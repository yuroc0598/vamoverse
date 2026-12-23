import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal


async def _junior_session() -> tuple[dict, dict, dict, str]:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(teacher, kind="group", capacity=4, priceCents=5000, methods=["cash"], audience="juniors")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    parent = await world.player("Parent Person")
    junior = await world.junior(parent, "Junior Person", 2016)
    await _db.db.query("UPDATE players SET ntrp = 3.0 WHERE id = $1", [junior["id"]])
    return teacher, parent, junior, session["id"]


async def test_juniors_session_refuses_an_adult(api: httpx.AsyncClient) -> None:
    _, parent, _, session_id = await _junior_session()
    [mine] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    denied = await api.post("/v1/bookings", headers=await on_the_phone(parent), json={"sessionId": session_id, "playerIds": [mine["id"]]})
    assert refusal(denied)[0:2] == (403, "forbidden"), denied.text[:200]


async def test_juniors_session_takes_the_junior(api: httpx.AsyncClient) -> None:
    _, parent, junior, session_id = await _junior_session()
    made = await api.post("/v1/bookings", headers=await on_the_phone(parent), json={"sessionId": session_id, "playerIds": [junior["id"]]})
    assert made.status_code == 201, made.text[:200]
    assert made.json()["booking"]["status"] == "confirmed"


async def test_adults_session_refuses_a_junior(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(teacher, kind="group", capacity=4, priceCents=5000, methods=["cash"], audience="adults")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    parent = await world.player("Parent Person")
    junior = await world.junior(parent, "Junior Person", 2016)
    await _db.db.query("UPDATE players SET ntrp = 3.0 WHERE id = $1", [junior["id"]])
    denied = await api.post("/v1/bookings", headers=await on_the_phone(parent), json={"sessionId": session["id"], "playerIds": [junior["id"]]})
    assert refusal(denied)[0:2] == (403, "forbidden"), denied.text[:200]
