import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people


async def _two_groups(teacher: dict) -> tuple[str, str]:
    a = await world.lesson(teacher, kind="group", capacity=4, audience="all", priceCents=9000, methods=["cash"], title="Group A")
    b = await world.lesson(teacher, kind="group", capacity=4, audience="all", priceCents=9000, methods=["cash"], title="Group B")
    a_id = {"id": await people.session_id(a["offering"]["id"])}
    b_id = {"id": await people.session_id(b["offering"]["id"])}
    return a_id["id"], b_id["id"]


async def _thread(api: httpx.AsyncClient, person: dict, coach_user_id: str) -> str:
    opened = await api.post("/v1/threads", headers=await on_the_phone(person), json={"userId": coach_user_id})
    assert opened.status_code == 201, opened.text[:200]
    thread_id = opened.json()["threadId"]
    sent = await api.post(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(person), json={"body": "Hi coach"})
    assert sent.status_code == 201, sent.text[:200]
    return thread_id


async def test_reported_and_plain_blocked_moves_refuse_identically(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach()
    a, b = await _two_groups(teacher)
    amy = await world.player("Amy Lin")
    dana = await world.player("Dana White")
    amy_booking = await api.post("/v1/bookings", headers=await on_the_phone(amy), json={"sessionId": a, "method": "cash"})
    dana_booking = await api.post("/v1/bookings", headers=await on_the_phone(dana), json={"sessionId": a, "method": "cash"})
    assert (amy_booking.status_code, dana_booking.status_code) == (201, 201)
    amy_thread = await _thread(api, amy, teacher["userId"])
    dana_thread = await _thread(api, dana, teacher["userId"])
    [evidence] = await _db.db.query("SELECT id FROM messages WHERE conversation_id = $1 AND sender_user_id = $2 LIMIT 1", [amy_thread, amy["userId"]])
    reported = await api.post(f"/v1/threads/{amy_thread}/report", headers=coach, json={"reason": "spam", "evidenceMessageIds": [evidence["id"]]})
    assert reported.status_code == 204, reported.text[:200]
    blocked = await api.put(f"/v1/threads/{dana_thread}/block", headers=coach)
    assert blocked.status_code == 204, blocked.text[:200]
    amy_err = await api.post(f"/v1/bookings/{amy_booking.json()['booking']['id']}/move", headers=await on_the_phone(amy), json={"sessionId": b})
    dana_err = await api.post(f"/v1/bookings/{dana_booking.json()['booking']['id']}/move", headers=await on_the_phone(dana), json={"sessionId": b})
    assert (amy_err.status_code, dana_err.status_code) == (403, 403)
    assert amy_err.json() == dana_err.json()
    assert amy_err.json()["error"]["details"] == {"reason": "blocked_pair"}


async def test_provider_blocked_move_refuses_identically(api: httpx.AsyncClient) -> None:
    teacher, _ = await people.coach()
    a, b = await _two_groups(teacher)
    cara = await world.player("Cara Doe")
    booking = await api.post("/v1/bookings", headers=await on_the_phone(cara), json={"sessionId": a, "method": "cash"})
    assert booking.status_code == 201
    await _db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], cara["userId"]])
    err = await api.post(f"/v1/bookings/{booking.json()['booking']['id']}/move", headers=await on_the_phone(cara), json={"sessionId": b})
    assert refusal(err)[0:2] == (403, "forbidden"), err.text[:200]
    assert err.json()["error"]["details"] == {"reason": "blocked_pair"}


async def test_family_self_move_records_old_date_for_both_viewers(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach()
    day = world.api_weekday(world.in_days(3))
    made = await world.lesson(
        teacher,
        kind="private",
        capacity=1,
        audience="all",
        priceCents=4000,
        methods=["cash"],
        startTime="09:00",
        repeatWeekdays=[day, (day + 1) % 7],
        endDate=world.in_days(30),
    )
    ids = (await people.session_ids(made["offering"]["id"]))[:2]
    player = await world.player()
    phone = await on_the_phone(player)
    booked = await api.post("/v1/bookings", headers=phone, json={"sessionId": ids[0], "method": "cash"})
    booking_id = booked.json()["booking"]["id"]
    before = (await api.get(f"/v1/bookings/{booking_id}", headers=phone)).json()
    assert (before["rescheduledFrom"], before["rescheduledBy"]) == (None, None)
    moved = await api.post(f"/v1/bookings/{booking_id}/move", headers=phone, json={"sessionId": ids[1]})
    assert moved.json()["rescheduledBy"] == "family"
    assert isinstance(moved.json()["rescheduledFrom"], str)
    for headers in (phone, coach):
        detail = (await api.get(f"/v1/bookings/{booking_id}", headers=headers)).json()
        assert (detail["rescheduledFrom"], detail["rescheduledBy"]) == (moved.json()["rescheduledFrom"], "family")


async def test_cross_class_self_move_is_refused_wrong_class(api: httpx.AsyncClient) -> None:
    teacher, _ = await people.coach()
    a = await world.lesson(teacher, kind="private", capacity=1, audience="all", priceCents=4000, methods=["cash"], startTime="09:00")
    other = await world.lesson(teacher, kind="private", capacity=1, audience="all", priceCents=4000, methods=["cash"], startTime="11:00")
    a_id = {"id": await people.session_id(a["offering"]["id"])}
    o_id = {"id": await people.session_id(other["offering"]["id"])}
    player = await world.player()
    booked = await api.post("/v1/bookings", headers=await on_the_phone(player), json={"sessionId": a_id["id"], "method": "cash"})
    err = await api.post(f"/v1/bookings/{booked.json()['booking']['id']}/move", headers=await on_the_phone(player), json={"sessionId": o_id["id"]})
    assert refusal(err)[0:2] == (409, "conflict"), err.text[:200]
    assert err.json()["error"]["details"]["reason"] == "wrong_class"
