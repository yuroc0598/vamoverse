import httpx

from app.core import db as _db
from app.domains.chat.service.threads import offering_thread
from tests import world
from tests.api.people import on_the_phone, refusal


async def _booked_clinic() -> tuple[dict, dict, str]:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(teacher, priceCents=5000, methods=["cash"], audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    person = await world.player()
    booking = await world.booked(person, session["id"], method="cash")
    assert booking["booking"]["id"]
    thread = await offering_thread(_db.db, teacher["providerId"], group["offering"]["id"])
    return teacher, person, thread


async def test_coach_pins_announces_and_sets_mode(api: httpx.AsyncClient) -> None:
    teacher, _, thread = await _booked_clinic()
    coach = await on_the_phone(teacher)
    said = await api.post(f"/v1/threads/{thread}/announcements", headers=coach, json={"body": "Practice at 6"})
    assert said.status_code == 201, said.text[:200]
    pinned = await api.post(f"/v1/threads/{thread}/pinned-messages", headers=coach, json={"messageId": said.json()["messageId"]})
    assert pinned.status_code == 200, pinned.text[:200]
    assert pinned.json()["unchanged"] is True
    mode = await api.put(f"/v1/threads/{thread}/mode", headers=coach, json={"mode": "announcement"})
    assert mode.json() == {"mode": "announcement"}


async def test_member_cannot_pin_announce_or_set_mode(api: httpx.AsyncClient) -> None:
    _, person, thread = await _booked_clinic()
    mine = await on_the_phone(person)
    assert refusal(await api.post(f"/v1/threads/{thread}/announcements", headers=mine, json={"body": "Hi"}))[0] == 403
    assert refusal(await api.post(f"/v1/threads/{thread}/pinned-messages", headers=mine, json={"messageId": "msg_nope"}))[0] in (
        403,
        404,
    )
    assert refusal(await api.put(f"/v1/threads/{thread}/mode", headers=mine, json={"mode": "announcement"}))[0] == 403
    assert refusal(await api.put(f"/v1/threads/{thread}/details", headers=mine, json={"time": "Thu 6 PM", "description": "x", "plan": None}))[0] in (403, 422)


async def test_stranger_sees_nothing(api: httpx.AsyncClient) -> None:
    _, _, thread = await _booked_clinic()
    stranger = await on_the_phone(await world.player("Stranger Person"))
    assert (await api.get(f"/v1/threads/{thread}/details", headers=stranger)).status_code in (403, 404)
    assert (await api.get(f"/v1/threads/{thread}/members", headers=stranger)).status_code in (403, 404)
