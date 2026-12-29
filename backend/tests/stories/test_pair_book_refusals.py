import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people


async def _join(api: httpx.AsyncClient, person: dict, teacher: dict) -> None:
    [row] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    joined = await api.post("/v1/me/coaches", headers=await on_the_phone(person), json={"code": row["code"]})
    assert joined.status_code in (200, 201), joined.text[:300]


async def _thread_with_message(api: httpx.AsyncClient, person: dict, teacher: dict) -> tuple[str, str]:
    opened = await api.post("/v1/threads", headers=await on_the_phone(person), json={"userId": teacher["userId"]})
    assert opened.status_code == 201, opened.text[:300]
    thread = opened.json()["threadId"]
    sent = await api.post(f"/v1/threads/{thread}/messages", headers=await on_the_phone(person), json={"body": "Hi coach"})
    assert sent.status_code == 201, sent.text[:300]
    return thread, sent.json()["id"]


async def test_report_and_plain_blocks_refuse_booking_with_the_same_message(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    made = await world.lesson(teacher, kind="group", title="Group B", capacity=4, audience="all")
    session = await people.session_id(made["offering"]["id"])
    amy = await world.player("Amy Lin")
    dana = await world.player("Dana White")
    await _join(api, amy, teacher)
    await _join(api, dana, teacher)
    amy_thread, amy_msg = await _thread_with_message(api, amy, teacher)
    dana_thread, _ = await _thread_with_message(api, dana, teacher)
    reported = await api.post(f"/v1/threads/{amy_thread}/report", headers=coach, json={"reason": "spam", "evidenceMessageIds": [amy_msg]})
    assert reported.status_code == 204, reported.text[:200]
    assert (await api.put(f"/v1/threads/{dana_thread}/block", headers=coach)).status_code == 204
    amy_err = await api.post("/v1/bookings", headers=await on_the_phone(amy), json={"sessionId": session, "method": "cash"})
    dana_err = await api.post("/v1/bookings", headers=await on_the_phone(dana), json={"sessionId": session, "method": "cash"})
    assert amy_err.status_code == dana_err.status_code == 403
    assert amy_err.json()["error"] == dana_err.json()["error"]
    assert amy_err.json()["error"]["message"] == "You can’t book Alex Rivera."
    assert amy_err.json()["error"]["details"] == {"reason": "blocked_pair"}


async def test_reported_pair_is_named_on_package_buy(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    await people.pay_methods(api, coach)
    saved = await api.post(
        "/v1/coach/packages",
        headers=coach,
        json={"name": "5 hitting sessions", "credits": 5, "priceCents": 27500, "durationMinutes": 90, "kinds": ["hitting"]},
    )
    assert saved.status_code == 201, saved.text[:300]
    maya = await world.player("Maya Chen")
    await _join(api, maya, teacher)
    thread, msg = await _thread_with_message(api, maya, teacher)
    reported = await api.post(f"/v1/threads/{thread}/report", headers=coach, json={"reason": "spam", "evidenceMessageIds": [msg]})
    assert reported.status_code == 204, reported.text[:200]
    bought = await api.post(f"/v1/packages/{saved.json()['id']}/purchases", headers=await on_the_phone(maya), json={"method": "venmo"})
    assert bought.status_code == 403, bought.text[:300]
    assert bought.json()["error"]["message"] == "You can’t book Alex Rivera."
    assert bought.json()["error"]["details"] == {"reason": "blocked_pair"}
