from uuid import uuid4

import httpx

from app.core import db
from app.shared import time as time_
from tests import world
from tests.api.people import on_the_phone


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _verified_coach(api: httpx.AsyncClient):
    import re

    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-rivera' WHERE id = $1", [teacher["providerId"]])
    headers = await on_the_phone(teacher)
    connected = await api.post("/v1/coach/payouts/connect", headers=_new(headers), json={"answer": "ok"})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    return teacher


async def _thread(api: httpx.AsyncClient, phone: dict[str, str], done: bool = False) -> dict:
    query = "?includeDone=true" if done else ""
    answer = await api.get(f"/v1/todo/thread{query}", headers=phone)
    assert answer.status_code == 200, answer.text[:300]
    return answer.json()


async def _session_id(offering_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    return row["id"]


async def _connect(api: httpx.AsyncClient, teacher, parent: dict) -> None:
    feeder = await world.lesson(teacher, kind="group", capacity=40, audience="all", startDate=world.in_days(9))
    first = await api.post("/v1/bookings", headers=_new(await on_the_phone(parent)), json={"sessionId": await _session_id(feeder["offering"]["id"])})
    assert first.status_code == 201, first.text[:300]


async def _invite(api: httpx.AsyncClient, teacher, parent: dict, player_id: str, day: int, methods: list[str]) -> str:
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=methods, startDate=world.in_days(day))
    sent = await api.post(
        f"/v1/coach/sessions/{await _session_id(lesson['offering']['id'])}/invites", headers=_new(await on_the_phone(teacher)), json={"playerId": player_id}
    )
    assert sent.status_code == 201, sent.text[:300]
    return sent.json()["bookingId"]


async def test_pay_item_has_day_kind_amount(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach(api)
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [parent["userId"]])
    await _connect(api, teacher, parent)
    bid = await _invite(api, teacher, parent, me["id"], 4, ["venmo"])
    answer = await api.post(f"/v1/bookings/{bid}/accept-invite", headers=_new(phone), json={"method": "venmo"})
    assert answer.status_code == 200, answer.text[:300]
    thread = await _thread(api, phone)
    [item] = [i for i in thread["open"] if i["id"] == f"pay:{bid}"]
    assert len(item["days"]) == 1 and item["days"][0]["changed"] is False
    assert item["sessionKind"] == "lesson"
    assert item["amount"] == {"text": "$90", "cents": 9000}


async def test_claim_item_has_day_kind_amount(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach(api)
    coach = await on_the_phone(teacher)
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [parent["userId"]])
    await _connect(api, teacher, parent)
    bid = await _invite(api, teacher, parent, me["id"], 4, ["venmo"])
    answer = await api.post(f"/v1/bookings/{bid}/accept-invite", headers=_new(phone), json={"method": "venmo"})
    assert answer.status_code == 200, answer.text[:300]
    reported = await api.post(f"/v1/bookings/{bid}/mark-sent", headers=_new(phone), json={"method": "venmo"})
    assert reported.status_code == 200, reported.text[:300]
    thread = await _thread(api, coach)
    [item] = [i for i in thread["open"] if i["id"] == f"claim:{bid}"]
    assert len(item["days"]) == 1
    assert item["sessionKind"] == "lesson"
    assert item["amount"] == {"text": "$90", "cents": 9000}


async def test_request_waiting_attendance_have_day_kind(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach(api)
    coach = await on_the_phone(teacher)
    asker = await world.player("Ann Ask")
    asker_phone = await on_the_phone(asker)
    await db.db.query("UPDATE players SET tier = 'beginner' WHERE user_id = $1", [asker["userId"]])
    lesson = await world.lesson(
        teacher, kind="group", capacity=6, audience="all", priceCents=4500, methods=["cash"], levelTiers=["intermediate"], startDate=world.in_days(10)
    )
    sid = await _session_id(lesson["offering"]["id"])
    made = await api.post("/v1/bookings", headers=_new(asker_phone), json={"sessionId": sid, "method": "cash"})
    assert made.status_code == 201, made.text[:300]
    assert made.json()["booking"]["status"] == "requested"
    full = await world.lesson(teacher, kind="group", capacity=1, audience="all", priceCents=4500, methods=["cash"], startDate=world.in_days(11))
    full_sid = await _session_id(full["offering"]["id"])
    first = await api.post("/v1/bookings", headers=_new(await on_the_phone(await world.player("Bill Full"))), json={"sessionId": full_sid})
    assert first.status_code == 201, first.text[:300]
    linger = await api.post("/v1/bookings", headers=_new(await on_the_phone(await world.player("Wendy Wait"))), json={"sessionId": full_sid})
    assert linger.json()["booking"]["status"] == "waitlisted"
    ended = await world.lesson(teacher, kind="group", capacity=6, audience="all", startDate=world.in_days(12))
    ended_sid = await _session_id(ended["offering"]["id"])
    booked = await api.post("/v1/bookings", headers=_new(await on_the_phone(await world.player("Ed Ended"))), json={"sessionId": ended_sid})
    assert booked.status_code == 201, booked.text[:300]
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [ended_sid])
    thread = await _thread(api, coach)
    kinds = {}
    for i in thread["open"]:
        if i["kind"] in ("join_request", "waiting", "attendance"):
            kinds.setdefault(i["kind"], i)
    assert set(kinds) == {"join_request", "waiting", "attendance"}
    for item in kinds.values():
        assert len(item["days"]) == 1, item["kind"]
        assert item["sessionKind"] == "group", item["kind"]


async def test_offer_and_camp_invite_have_day_kind(api: httpx.AsyncClient, database: db.Db) -> None:
    from app.domains.events.schemas import NewEvent
    from app.domains.events.service.host_events import create_event, publish_event

    teacher = await _verified_coach(api)
    coach = await on_the_phone(teacher)
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [parent["userId"]])
    await _connect(api, teacher, parent)
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["venmo"], startDate=world.in_days(5))
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": await _session_id(lesson["offering"]["id"])})
    bid = made.json()["booking"]["id"]
    await db.db.query("UPDATE bookings SET status = 'offered', payment_status = 'due', offer_expires_at = now() + interval '1 day' WHERE id = $1", [bid])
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
    made_event = await create_event(db.db, teacher["providerId"], teacher, NewEvent.model_validate(data))
    await publish_event(db.db, teacher, made_event["event"]["id"])
    sent = await api.post(
        f"/v1/host/events/{made_event['event']['id']}/options/{made_event['options'][0]['id']}/invites", headers=_new(coach), json={"playerId": me["id"]}
    )
    assert sent.status_code == 201, sent.text[:300]
    thread = await _thread(api, phone)
    [offer] = [i for i in thread["open"] if i["id"] == f"offer:{bid}"]
    assert len(offer["days"]) == 1 and offer["sessionKind"] == "lesson"
    [invite] = [i for i in thread["open"] if i["id"] == f"event_invite:{sent.json()['registrationId']}"]
    assert len(invite["days"]) >= 1 and invite["sessionKind"] == "camp"


async def test_camp_pay_item_has_bill_days(api: httpx.AsyncClient, database: db.Db) -> None:
    from app.domains.events.schemas import NewEvent
    from app.domains.events.service.host_events import create_event, publish_event

    teacher = await _verified_coach(api)
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [parent["userId"]])
    await _connect(api, teacher, parent)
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
    made_event = await create_event(db.db, teacher["providerId"], teacher, NewEvent.model_validate(data))
    await publish_event(db.db, teacher, made_event["event"]["id"])
    placed = await api.post(
        f"/v1/events/{made_event['event']['id']}/registrations",
        headers=_new(phone),
        json={"optionId": made_event["options"][0]["id"], "playerId": me["id"], "method": "cash", "photoConsent": True},
    )
    assert placed.status_code == 201, placed.text[:300]
    thread = await _thread(api, phone)
    pays = [i for i in thread["open"] if i["kind"] == "pay" and i["sessionKind"] == "camp"]
    assert pays != []
    assert len(pays[0]["days"]) >= 2
    assert pays[0]["amount"]["cents"] == 5000


async def test_place_only_move_names_place(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach(api)
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="private", capacity=1)
    sid = await _session_id(lesson["offering"]["id"])
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": sid})
    assert made.status_code == 201, made.text[:300]
    coach = await on_the_phone(teacher)
    court = await api.post("/v1/coach/courts", headers=_new(coach), json={"name": "Far Court"})
    assert court.status_code == 201, court.text[:300]
    wish = {"sessionId": sid, "place": {"courtId": court.json()["id"]}}
    glimpse = await api.post("/v1/coach/move-preview", headers=coach, json={"wish": wish})
    assert glimpse.status_code == 200, glimpse.text[:300]
    asked = await api.post(
        "/v1/coach/move-requests",
        headers=_new(coach),
        json={"wish": wish, "version": glimpse.json()["version"], "reasonKey": "court_availability", "ifDeclined": "keep"},
    )
    assert asked.status_code == 201, asked.text[:300]
    change_id = asked.json()["card"]["changeId"]
    thread = await _thread(api, phone)
    [item] = [i for i in thread["open"] if i["id"] == f"move_request:{change_id}"]
    assert item["days"][0].get("newPlace") != ""
    accept = next(a for a in item["actions"] if a["key"] == "accept")
    done = await api.post(accept["request"]["path"], headers=_new(phone), json=accept["request"]["body"])
    assert done.status_code == 200, done.text[:300]
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    full = await _thread(api, phone, done=True)
    [finished] = [i for i in full["done"] if i["id"] == f"move_request:{change_id}:{me['id']}"]
    assert finished["title"] == "Alex asked to change the place of a private lesson"
    assert finished["outcome"].startswith("You accepted. Now ") and "Far Court" in finished["outcome"]


async def test_coach_decline_cancel_says_cancelled(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach(api)
    coach = await on_the_phone(teacher)
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["venmo"], startDate=world.in_days(6), repeatWeekdays=[1, 3])
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": await _session_id(lesson["offering"]["id"])})
    bid = made.json()["booking"]["id"]
    targets = await api.get(f"/v1/bookings/{bid}/move-targets", headers=phone)
    assert targets.status_code == 200, targets.text[:300]
    body = targets.json()
    asked = await api.post(
        f"/v1/bookings/{bid}/move-requests",
        headers=_new(phone),
        json={"version": body["version"], "time": body["times"][0]["ref"], "reasonKey": "work_school", "ifDeclined": "cancel"},
    )
    assert asked.status_code == 201, asked.text[:300]
    change_id = asked.json()["changeId"]
    thread = await _thread(api, coach)
    [item] = [i for i in thread["open"] if i["id"] == f"move_ask:{change_id}"]
    decline = next(a for a in item["actions"] if a["key"] == "decline")
    assert decline["confirm"]["confirmLabel"] == "Decline and cancel lesson"
    assert decline["confirm"]["text"].startswith("Maya chose to cancel if the new time doesn’t work.")
    [booked] = await db.db.query("SELECT s.starts_at AS at FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.id = $1", [bid])
    day = time_.format_date_time(booked["at"], "America/Los_Angeles", {"hour": None, "minute": None})
    assert f"the lesson on {day} · " in decline["confirm"]["text"], decline["confirm"]["text"]
    done = await api.post(decline["request"]["path"], headers=_new(coach), json=decline["request"]["body"])
    assert done.status_code == 200, done.text[:300]
    full = await _thread(api, coach, done=True)
    [finished] = [i for i in full["done"] if i["id"] == f"move_ask:{change_id}"]
    assert finished["title"] == "Maya asked to move a private lesson"
    assert finished["outcome"] == "You declined. The lesson is cancelled."


async def test_attendance_counts_absent_and_updates(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach(api)
    coach = await on_the_phone(teacher)
    lesson = await world.lesson(teacher, kind="group", capacity=6, audience="all", startDate=world.in_days(1))
    sid = await _session_id(lesson["offering"]["id"])
    bids = []
    for n in range(5):
        who = await on_the_phone(await world.player(f"Kid Number {n}"))
        made = await api.post("/v1/bookings", headers=_new(who), json={"sessionId": sid})
        assert made.status_code == 201, made.text[:300]
        bids.append(made.json()["booking"]["id"])
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [sid])
    thread = await _thread(api, coach)
    [item] = [i for i in thread["open"] if i["id"] == f"attendance:{sid}"]
    assert len(item["days"]) == 1 and item["sessionKind"] == "group"
    marked = await api.put(f"/v1/coach/bookings/{bids[0]}/attendance", headers=_new(coach), json={"outcome": "no_show"})
    assert marked.status_code == 200, marked.text[:300]
    full = await _thread(api, coach, done=True)
    [first] = [i for i in full["done"] if i["id"] == f"attendance:{sid}"]
    assert first["outcome"] == "Saved attendance · 4 of 5 came"
    present = await api.put(f"/v1/coach/bookings/{bids[0]}/attendance", headers=_new(coach), json={"outcome": "attended"})
    assert present.status_code == 200, present.text[:300]
    again = await _thread(api, coach, done=True)
    [second] = [i for i in again["done"] if i["id"] == f"attendance:{sid}"]
    assert second["outcome"] == "Saved attendance · everyone came"
