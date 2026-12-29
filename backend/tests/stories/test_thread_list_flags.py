import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as help


async def _coach() -> tuple[dict, dict]:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    return teacher, await on_the_phone(teacher)


async def _joined(api: httpx.AsyncClient, teacher: dict, name: str = "Maya Chen") -> dict:
    person = await world.player(name)
    [row] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    joined = await api.post("/v1/me/coaches", headers=await on_the_phone(person), json={"code": row["code"]})
    assert joined.status_code in (200, 201), joined.text[:300]
    return person


async def _threads(api: httpx.AsyncClient, headers) -> list:
    listed = await api.get("/v1/threads", headers=headers)
    assert listed.status_code == 200, listed.text[:300]
    return listed.json()["items"]


async def test_pending_invite_needs_action_until_accepted(api: httpx.AsyncClient) -> None:
    teacher, _ = await _coach()
    maya = await _joined(api, teacher)
    maya_id = await help.player_id(maya["userId"])
    await world.lesson(teacher, kind="private", capacity=1, priceCents=0, audience="all", forPlayerId=maya_id)
    [invited] = await _db.db.query("SELECT id FROM bookings WHERE player_id = $1 AND status = 'invited'", [maya_id])
    tid = (await api.post("/v1/threads", headers=await on_the_phone(maya), json={"providerId": teacher["providerId"]})).json()["threadId"]
    assert next(t for t in await _threads(api, await on_the_phone(maya)) if t["id"] == tid)["needsAction"] is True
    accepted = await api.post(f"/v1/bookings/{invited['id']}/accept-invite", headers=await on_the_phone(maya), json={})
    assert accepted.status_code == 200, accepted.text[:300]
    assert next(t for t in await _threads(api, await on_the_phone(maya)) if t["id"] == tid)["needsAction"] is False


async def test_thread_without_open_action_needs_nothing(api: httpx.AsyncClient) -> None:
    teacher, _ = await _coach()
    maya = await _joined(api, teacher)
    tid = (await api.post("/v1/threads", headers=await on_the_phone(maya), json={"providerId": teacher["providerId"]})).json()["threadId"]
    assert (await api.post(f"/v1/threads/{tid}/messages", headers=await on_the_phone(maya), json={"body": "Hi coach"})).status_code == 201
    assert next(t for t in await _threads(api, await on_the_phone(maya)) if t["id"] == tid)["needsAction"] is False


async def test_open_payment_claim_needs_action_only_for_the_coach(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach()
    await _db.db.query("UPDATE providers SET venmo_handle = 'alex-rivera-tennis' WHERE id = $1", [teacher["providerId"]])
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=3500, methods=["venmo"], audience="all")
    session = await help.session_id(lesson["offering"]["id"])
    dave = await _joined(api, teacher, "Dave Kim")
    booking = (await help.book(api, dave, session, method="venmo"))["booking"]
    assert (await api.post(f"/v1/bookings/{booking['id']}/mark-sent", headers=await on_the_phone(dave), json={"method": "venmo"})).status_code == 200
    tid = (await api.post("/v1/threads", headers=await on_the_phone(dave), json={"providerId": teacher["providerId"]})).json()["threadId"]
    assert next(t for t in await _threads(api, coach) if t["id"] == tid)["needsAction"] is True
    assert next(t for t in await _threads(api, await on_the_phone(dave)) if t["id"] == tid)["needsAction"] is False
    assert (await api.post(f"/v1/coach/bookings/{booking['id']}/mark-paid", headers=coach, json={})).status_code == 200
    assert next(t for t in await _threads(api, coach) if t["id"] == tid)["needsAction"] is False
