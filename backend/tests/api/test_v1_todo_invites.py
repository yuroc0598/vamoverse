from uuid import uuid4

import httpx

from app.core import db
from app.shared.time import clock
from tests import world
from tests.api.people import on_the_phone


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _verified_coach():
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    return teacher


async def _session_id(offering_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    return row["id"]


async def _self_player_id(user_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [user_id])
    return row["id"]


async def _thread(api: httpx.AsyncClient, phone: dict[str, str], done: bool = False) -> dict:
    query = "?includeDone=true" if done else ""
    answer = await api.get(f"/v1/todo/thread{query}", headers=phone)
    assert answer.status_code == 200, answer.text[:300]
    return answer.json()


_CONNECTED: dict[str, bool] = {}


async def _connect(api: httpx.AsyncClient, teacher, parent: dict, player_id: str) -> None:
    if parent["userId"] in _CONNECTED:
        return
    feeder = await world.lesson(teacher, kind="group", capacity=40, audience="all", startDate=world.in_days(9))
    phone = await on_the_phone(parent)
    body: dict = {"sessionId": await _session_id(feeder["offering"]["id"])}
    if player_id != await _self_player_id(parent["userId"]):
        body["playerIds"] = [player_id]
    first = await api.post("/v1/bookings", headers=_new(phone), json=body)
    assert first.status_code == 201, first.text[:300]
    _CONNECTED[parent["userId"]] = True


async def _invite_to_session(api: httpx.AsyncClient, teacher, parent: dict, session_id: str, player_id: str) -> str:
    await _connect(api, teacher, parent, player_id)
    sent = await api.post(f"/v1/coach/sessions/{session_id}/invites", headers=_new(await on_the_phone(teacher)), json={"playerId": player_id})
    assert sent.status_code == 201, sent.text[:300]
    return sent.json()["bookingId"]


async def _camp_invite(api: httpx.AsyncClient, teacher, parent: dict, player_id: str) -> tuple[str, str]:
    from app.domains.events.schemas import NewEvent
    from app.domains.events.service.host_events import create_event, publish_event

    await _connect(api, teacher, parent, player_id)
    assert teacher["providerId"] is not None
    data = {
        "kind": "camp",
        "locationName": "Central Park Courts",
        "title": "Junior Camp",
        "audience": "all",
        "capacity": 20,
        "schedule": {"startDate": world.in_days(4), "endDate": world.in_days(6), "startTime": "09:00", "endTime": "12:00"},
        "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        "methods": ["cash"],
        "options": [{"label": "Whole camp", "priceCents": 5000}],
    }
    made = await create_event(db.db, teacher["providerId"], teacher, NewEvent.model_validate(data))
    await publish_event(db.db, teacher, made["event"]["id"])
    sent = await api.post(
        f"/v1/host/events/{made['event']['id']}/options/{made['options'][0]['id']}/invites",
        headers=_new(await on_the_phone(teacher)),
        json={"playerId": player_id},
    )
    assert sent.status_code == 201, sent.text[:300]
    return sent.json()["registrationId"], made["event"]["id"]


async def test_lesson_invite_item_has_invite(api: httpx.AsyncClient, database: db.Db) -> None:
    clock.pin(clock.now())
    try:
        teacher = await _verified_coach()
        parent = await world.player("Maya Chen")
        phone = await on_the_phone(parent)
        lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["cash"], startDate=world.in_days(3))
        booking_id = await _invite_to_session(api, teacher, parent, await _session_id(lesson["offering"]["id"]), await _self_player_id(parent["userId"]))
        thread = await _thread(api, phone)
        [item] = [i for i in thread["open"] if i["id"] == f"invite:{booking_id}"]
        assert (item["kind"], item["group"]) == ("invite", "reply")
        invite = item["invite"]
        assert (invite["inviteId"], invite["kind"], invite["state"]) == (booking_id, "lesson", "waiting")
        assert invite["allowed"] == ["accept", "decline"] and item["dueAt"] == invite["answerBy"] and item["dueSoon"] is False
        assert len(item["days"]) == 1 and item["people"] == [] and item["sessionKind"] == "lesson"
        assert item["amount"] == {"text": "$90", "cents": 9000}
        assert item["allowed"] == ["accept", "decline"]
    finally:
        clock.pin(None)


async def test_junior_invite_names_the_child(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Dave Kim")
    phone = await on_the_phone(parent)
    junior = await world.junior(parent, "Noah Kim", 2015)
    await db.db.query("UPDATE players SET tier = 'beginner' WHERE id = $1", [junior["id"]])
    lesson = await world.lesson(teacher, kind="group", capacity=6, audience="all")
    booking_id = await _invite_to_session(api, teacher, parent, await _session_id(lesson["offering"]["id"]), junior["id"])
    thread = await _thread(api, phone)
    [item] = [i for i in thread["open"] if i["id"] == f"invite:{booking_id}"]
    assert item["people"] == [{"playerId": junior["id"], "name": "Noah Kim"}]
    assert item["invite"]["forPlayer"] == {"playerId": junior["id"], "name": "Noah Kim"}


async def test_camp_invite_item_has_days_and_both_actions(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Dave Kim")
    phone = await on_the_phone(parent)
    junior = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'beginner' WHERE id = $1", [junior["id"]])
    registration_id, _ = await _camp_invite(api, teacher, parent, junior["id"])
    thread = await _thread(api, phone)
    [item] = [i for i in thread["open"] if i["id"] == f"event_invite:{registration_id}"]
    assert (item["kind"], item["group"], item["sessionKind"]) == ("event_invite", "reply", "camp")
    assert item["invite"]["kind"] == "camp" and len(item["days"]) == 3
    assert item["people"] == [{"playerId": junior["id"], "name": "Leo Kim"}]
    assert item["amount"] == {"text": "$50", "cents": 5000}
    assert item["allowed"] == ["signup", "decline"]
    signup, decline = item["actions"]
    [reg] = await db.db.query("SELECT event_id, option_id FROM event_registrations WHERE id = $1", [registration_id])
    assert (signup["key"], signup["path"]) == ("signup", f"/e/{reg['event_id']}?option={reg['option_id']}")
    assert (decline["key"], decline["request"]["path"]) == ("decline", f"/v1/registrations/{registration_id}/decline")
    assert decline["confirm"] is not None


async def test_series_invite_attaches_first_booking(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    mine = await _self_player_id(parent["userId"])
    lesson = await world.lesson(teacher, kind="group", capacity=6, audience="all", repeatWeekdays=[1, 3])
    offering_id = lesson["offering"]["id"]
    sessions = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [offering_id])
    assert len(sessions) >= 2
    first = await _invite_to_session(api, teacher, parent, sessions[0]["id"], mine)
    second = await _invite_to_session(api, teacher, parent, sessions[1]["id"], mine)
    _ = second
    thread = await _thread(api, phone)
    [item] = [i for i in thread["open"] if i["kind"] == "invite_series"]
    assert item["id"] == f"invite_series:{offering_id}:{mine}"
    assert item["invite"]["inviteId"] == first
    assert len(item["days"]) == 2 and [d["changed"] for d in item["days"]] == [False, False]
    assert item["dueAt"] == min(item["invite"]["answerBy"], item["days"] and item["invite"]["answerBy"])
    [row] = await db.db.query("SELECT price_cents FROM bookings WHERE id = $1", [first])
    [row2] = await db.db.query("SELECT price_cents FROM bookings WHERE id = $1", [second])
    assert item["amount"] == {"text": item["amount"]["text"], "cents": row["price_cents"] + row2["price_cents"]}


async def test_camp_decline_lands_in_done(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Dave Kim")
    phone = await on_the_phone(parent)
    junior = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'beginner' WHERE id = $1", [junior["id"]])
    registration_id, _ = await _camp_invite(api, teacher, parent, junior["id"])
    thread = await _thread(api, phone)
    [item] = [i for i in thread["open"] if i["id"] == f"event_invite:{registration_id}"]
    decline = next(a for a in item["actions"] if a["key"] == "decline")
    done = await api.post(decline["request"]["path"], headers=_new(phone), json=decline["request"]["body"])
    assert done.status_code == 200, done.text[:300]
    full = await _thread(api, phone, done=True)
    assert [i for i in full["open"] if i["id"] == f"event_invite:{registration_id}"] == []
    [finished] = [i for i in full["done"] if i["id"] == f"event_invite:{registration_id}"]
    assert finished["outcome"] == "Declined the invite from Alex"


async def test_camp_signup_lands_in_done(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Dave Kim")
    phone = await on_the_phone(parent)
    junior = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'beginner' WHERE id = $1", [junior["id"]])
    registration_id, event_id = await _camp_invite(api, teacher, parent, junior["id"])
    [option] = await db.db.query("SELECT option_id FROM event_registrations WHERE id = $1", [registration_id])
    signed = await api.post(
        f"/v1/events/{event_id}/registrations", headers=_new(phone), json={"optionId": option["option_id"], "playerId": junior["id"], "photoConsent": True}
    )
    assert signed.status_code == 201, signed.text[:300]
    full = await _thread(api, phone, done=True)
    [finished] = [i for i in full["done"] if i["id"] == f"event_invite:{registration_id}"]
    assert finished["outcome"] == "Signed up for Junior Camp."


async def test_lesson_decline_lands_in_done(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["cash"])
    booking_id = await _invite_to_session(api, teacher, parent, await _session_id(lesson["offering"]["id"]), await _self_player_id(parent["userId"]))
    thread = await _thread(api, phone)
    [item] = [i for i in thread["open"] if i["id"] == f"invite:{booking_id}"]
    decline = next(a for a in item["actions"] if a["key"] == "decline")
    done = await api.post(decline["request"]["path"], headers=_new(phone), json=decline["request"]["body"])
    assert done.status_code == 200, done.text[:300]
    full = await _thread(api, phone, done=True)
    [finished] = [i for i in full["done"] if i["id"] == f"invite:{booking_id}"]
    assert finished["outcome"] == "Declined the invite from Alex"


async def test_family_thread_paths_never_coach_pages(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    mine = await _self_player_id(parent["userId"])
    coach = await on_the_phone(teacher)
    await _connect(api, teacher, parent, mine)
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["cash"], startDate=world.in_days(7))
    await _invite_to_session(api, teacher, parent, await _session_id(lesson["offering"]["id"]), mine)
    series = await world.lesson(teacher, kind="group", capacity=6, audience="all", repeatWeekdays=[1, 3])
    sessions = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [series["offering"]["id"]])
    await _invite_to_session(api, teacher, parent, sessions[0]["id"], mine)
    await _invite_to_session(api, teacher, parent, sessions[1]["id"], mine)
    junior = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'beginner' WHERE id = $1", [junior["id"]])
    await _camp_invite(api, teacher, parent, junior["id"])
    priced = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["cash"], startDate=world.in_days(8), startTime="10:00")
    owed = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": await _session_id(priced["offering"]["id"]), "method": "cash"})
    assert owed.status_code == 201, owed.text[:300]
    askable = await world.lesson(teacher, kind="private", capacity=1, repeatWeekdays=[2, 4], startDate=world.in_days(12))
    [first] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [askable["offering"]["id"]])
    booked = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": first["id"]})
    assert booked.status_code == 201, booked.text[:300]
    wish = {"sessionId": first["id"], "startTime": "19:00"}
    body = (await api.post("/v1/coach/move-preview", headers=coach, json={"wish": wish})).json()
    asked = await api.post(
        "/v1/coach/move-requests",
        headers=_new(coach),
        json={"wish": wish, "version": body["version"], "reasonKey": "court_availability", "ifDeclined": "keep"},
    )
    assert asked.status_code == 201, asked.text[:300]
    [feeder] = await db.db.query("SELECT session_id FROM bookings WHERE booked_by_user_id = $1 ORDER BY created_at LIMIT 1", [parent["userId"]])
    glimpse = await api.post("/v1/coach/move-preview", headers=coach, json={"wish": {"sessionId": feeder["session_id"], "startTime": "19:00"}})
    assert glimpse.status_code == 200, glimpse.text[:300]
    moved = await api.post(
        "/v1/coach/move-now",
        headers={**coach, "Idempotency-Key": uuid4().hex},
        json={"wish": {"sessionId": feeder["session_id"], "startTime": "19:00"}, "version": glimpse.json()["version"], "reasonKey": "court_availability"},
    )
    assert moved.status_code == 200, moved.text[:400]
    offered_lesson = await world.lesson(teacher, kind="private", capacity=1, startDate=world.in_days(10))
    offered_bid = await _invite_to_session(api, teacher, parent, await _session_id(offered_lesson["offering"]["id"]), mine)
    await db.db.query("UPDATE bookings SET status = 'offered', offer_expires_at = now() + interval '1 day' WHERE id = $1", [offered_bid])
    thread = await _thread(api, phone)
    kinds = {i["kind"] for i in thread["open"]}
    assert {"invite", "invite_series", "event_invite", "pay", "move_request", "move_ok", "offer"} <= kinds, kinds
    for item in thread["open"]:
        for action in item["actions"]:
            path = action.get("path")
            assert path is None or (not path.startswith("/events/") and not path.startswith("/sessions/")), (item["id"], path)
