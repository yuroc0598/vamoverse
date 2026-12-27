import re
from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _verified_coach(api: httpx.AsyncClient | None = None):
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    if api is not None:
        headers = await on_the_phone(teacher)
        connected = await api.post("/v1/coach/payouts/connect", headers=_new(headers), json={"answer": "ok"})
        provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
        await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    return teacher


async def _session_id(offering_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    return row["id"]


async def _simulate_checkout(api: httpx.AsyncClient, checkout_url: str) -> None:
    payment = re.search(r"id=(pay_[0-9a-f]+)", checkout_url).group(1)
    done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert done.status_code == 200, done.text[:300]


async def _thread(api: httpx.AsyncClient, phone: dict[str, str], done: bool = False) -> dict:
    query = "?includeDone=true" if done else ""
    answer = await api.get(f"/v1/todo/thread{query}", headers=phone)
    assert answer.status_code == 200, answer.text[:300]
    return answer.json()


async def test_accepted_and_paid_invite_lands_in_done(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach(api)
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    coach = await on_the_phone(teacher)
    feeder = await world.lesson(teacher, kind="group", capacity=40, audience="all", startDate=world.in_days(9))
    first = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": await _session_id(feeder["offering"]["id"])})
    assert first.status_code == 201, first.text[:300]
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["card"])
    session_id = await _session_id(lesson["offering"]["id"])
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    sent = await api.post(f"/v1/coach/sessions/{session_id}/invites", headers=_new(coach), json={"playerId": me["id"]})
    assert sent.status_code == 201, sent.text[:300]
    booking_id = sent.json()["bookingId"]
    assert [i for i in (await _thread(api, phone))["open"] if i["id"] == f"invite:{booking_id}"]
    accepted = await api.post(f"/v1/bookings/{booking_id}/accept-invite", headers=_new(phone), json={"method": "card"})
    assert accepted.status_code == 200, accepted.text[:300]
    assert accepted.json()["checkoutUrl"] is not None
    await _simulate_checkout(api, accepted.json()["checkoutUrl"])
    full = await _thread(api, phone, done=True)
    assert [i for i in full["open"] if i["id"] == f"invite:{booking_id}"] == []
    [finished] = [i for i in full["done"] if i["id"] == f"invite:{booking_id}"]
    assert finished["outcome"] == "Paid Alex $93"


async def test_request_answered_in_chat_lands_in_done(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    coach = await on_the_phone(teacher)
    lesson = await world.lesson(teacher, levelTiers=["advanced"])
    sid = await _session_id(lesson["offering"]["id"])
    asker = await world.player("Uma Rao")
    made = await api.post("/v1/bookings", headers=_new(await on_the_phone(asker)), json={"sessionId": sid})
    assert made.json()["booking"]["status"] == "requested"
    booking_id = made.json()["booking"]["id"]
    assert [i for i in (await _thread(api, coach))["open"] if i["id"] == f"request:{booking_id}"]
    approved = await api.post(f"/v1/coach/bookings/{booking_id}/approve", headers=_new(coach), json={})
    assert approved.status_code == 200, approved.text[:300]
    full = await _thread(api, coach, done=True)
    [finished] = [i for i in full["done"] if i["id"] == f"request:{booking_id}"]
    assert finished["outcome"] == "Let Uma in"


async def test_reported_bill_lands_in_done(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    await db.db.query("UPDATE providers SET venmo_handle = 'alexrivera' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["venmo"])
    session_id = await _session_id(lesson["offering"]["id"])
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": session_id, "method": "venmo"})
    assert made.status_code == 201, made.text[:300]
    booking_id = made.json()["booking"]["id"]
    thread = await _thread(api, phone)
    [item] = [i for i in thread["open"] if i["id"] == f"pay:{booking_id}"]
    [action] = [a for a in item["actions"] if a["key"] == "iPaid"]
    sent = await api.post(action["request"]["path"], headers=_new(phone), json=action["request"]["body"])
    assert sent.status_code == 200, sent.text[:300]
    full = await _thread(api, phone, done=True)
    assert [i for i in full["open"] if i["id"] == f"pay:{booking_id}"] == []
    [finished] = [i for i in full["done"] if i["id"] == f"pay:{booking_id}"]
    assert finished["outcome"] == "Reported $90 sent · waiting for Alex"


async def test_move_answered_on_booking_page_lands_in_done(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="private", capacity=1)
    session_id = await _session_id(lesson["offering"]["id"])
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": session_id})
    assert made.status_code == 201, made.text[:300]
    booking_id = made.json()["booking"]["id"]
    coach = await on_the_phone(teacher)
    glimpse = await api.post("/v1/coach/move-preview", headers=coach, json={"wish": {"sessionId": session_id, "startTime": "19:00"}})
    assert glimpse.status_code == 200, glimpse.text[:300]
    asked = await api.post(
        "/v1/coach/move-requests",
        headers=_new(coach),
        json={
            "wish": {"sessionId": session_id, "startTime": "19:00"},
            "version": glimpse.json()["version"],
            "reasonKey": "court_availability",
            "ifDeclined": "keep",
        },
    )
    assert asked.status_code == 201, asked.text[:300]
    change_id = asked.json()["card"]["changeId"]
    assert [i for i in (await _thread(api, phone))["open"] if i["id"] == f"move_request:{change_id}"]
    answered = await api.post(f"/v1/bookings/{booking_id}/accept-change", headers=_new(phone), json={})
    assert answered.status_code == 200, answered.text[:300]
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    full = await _thread(api, phone, done=True)
    [finished] = [i for i in full["done"] if i["id"] == f"move_request:{change_id}:{me['id']}"]
    assert finished["outcome"].startswith("You accepted")


async def test_271_mixed_answers_leave_two_done_rows_and_no_moved_line(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Dave Kim")
    phone = await on_the_phone(parent)
    noah = await world.junior(parent, "Noah Kim", 2015)
    leo = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'beginner' WHERE id = ANY($1)", [[noah["id"], leo["id"]]])
    lesson = await world.lesson(teacher, kind="group", capacity=6, audience="all")
    session_id = await _session_id(lesson["offering"]["id"])
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": session_id, "playerIds": [noah["id"], leo["id"]]})
    assert made.status_code == 201, made.text[:300]
    coach = await on_the_phone(teacher)
    glimpse = await api.post("/v1/coach/move-preview", headers=coach, json={"wish": {"sessionId": session_id, "startTime": "19:00"}})
    assert glimpse.status_code == 200, glimpse.text[:300]
    asked = await api.post(
        "/v1/coach/move-requests",
        headers=_new(coach),
        json={"wish": {"sessionId": session_id, "startTime": "19:00"}, "version": glimpse.json()["version"], "reasonKey": "court_availability"},
    )
    assert asked.status_code == 201, asked.text[:300]
    change_id = asked.json()["card"]["changeId"]
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=phone)).json()
    answered = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=_new(phone),
        json={"version": seen["version"], "answers": [{"playerId": noah["id"], "choice": "no"}, {"playerId": leo["id"], "choice": "yes"}]},
    )
    assert answered.status_code == 200, answered.text[:300]
    full = await _thread(api, phone, done=True)
    assert [i for i in full["open"] if i["kind"] == "move_ok"] == []
    done = [i for i in full["done"] if i["id"].startswith(f"move_request:{change_id}:")]
    assert [i["title"] for i in sorted(done, key=lambda i: i["title"])] == ["Alex asked to move Leo’s Group lesson", "Alex asked to move Noah’s Group lesson"]
    by_player = {i["id"].rsplit(":", 1)[1]: i for i in done}
    assert re.fullmatch(r"You accepted\. The class is now \w+, \w+ \d+ · \d+–\d+ PM\.", by_player[leo["id"]]["outcome"])
    assert by_player[noah["id"]]["outcome"] == "You declined. Noah is off this class."


async def test_card_paid_bill_lands_in_done(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach(api)
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["card"])
    session_id = await _session_id(lesson["offering"]["id"])
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": session_id, "method": "card"})
    assert made.status_code == 201, made.text[:300]
    booking_id = made.json()["booking"]["id"]
    await db.db.query("UPDATE bookings SET status = 'confirmed', payment_status = 'failed', charge_failed_at = now() WHERE id = $1", [booking_id])
    await db.db.query("UPDATE payments SET status = 'canceled' WHERE booking_id = $1", [booking_id])
    thread = await _thread(api, phone)
    [item] = [i for i in thread["open"] if i["id"] == f"pay:{booking_id}"]
    [action] = [a for a in item["actions"] if a["key"] == "pay"]
    paid = await api.post(action["request"]["path"], headers=_new(phone), json=action["request"]["body"])
    assert paid.status_code == 200, paid.text[:300]
    await _simulate_checkout(api, paid.json()["checkoutUrl"])
    full = await _thread(api, phone, done=True)
    assert [i for i in full["open"] if i["id"] == f"pay:{booking_id}"] == []
    [finished] = [i for i in full["done"] if i["id"] == f"pay:{booking_id}"]
    assert finished["outcome"] == "Paid Alex $93"
