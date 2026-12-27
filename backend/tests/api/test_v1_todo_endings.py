import re
from uuid import uuid4
from zoneinfo import ZoneInfo

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _verified_coach(api: httpx.AsyncClient):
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


async def _connect(api: httpx.AsyncClient, teacher, parent: dict, session_id: str | None = None, player_ids: list[str] | None = None) -> str:
    if session_id is None:
        feeder = await world.lesson(teacher, kind="group", capacity=40, audience="all", startDate=world.in_days(9))
        [frow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [feeder["offering"]["id"]])
        session_id = frow["id"]
    phone = await on_the_phone(parent)
    body: dict = {"sessionId": session_id}
    if player_ids:
        body["playerIds"] = player_ids
    first = await api.post("/v1/bookings", headers=_new(phone), json=body)
    assert first.status_code == 201, first.text[:300]
    return session_id


async def _invite(api: httpx.AsyncClient, teacher, parent: dict, player_id: str, day: int, methods: list[str]) -> str:
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=methods, startDate=world.in_days(day))
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    sent = await api.post(f"/v1/coach/sessions/{row['id']}/invites", headers=_new(await on_the_phone(teacher)), json={"playerId": player_id})
    assert sent.status_code == 201, sent.text[:300]
    return sent.json()["bookingId"]


async def _camp_invite(api: httpx.AsyncClient, teacher, parent: dict, player_id: str, capacity: int = 20) -> tuple[str, str, str]:
    from app.domains.events.schemas import NewEvent
    from app.domains.events.service.host_events import create_event, publish_event

    data = {
        "kind": "camp",
        "locationName": "Central Park Courts",
        "title": "Junior Camp",
        "audience": "all",
        "capacity": capacity,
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
    return sent.json()["registrationId"], made["event"]["id"], made["options"][0]["id"]


def _only_done(thread: dict, item_id: str) -> dict:
    [found] = [i for i in thread["done"] if i["id"] == item_id]
    return found


async def test_every_invite_ending_lands_once_on_both_sides(api: httpx.AsyncClient, database: db.Db) -> None:
    from app.domains.bookings.service.allocation_holds import expire_holds
    from app.domains.chat.service.threads import direct_thread

    teacher = await _verified_coach(api)
    coach = await on_the_phone(teacher)
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [parent["userId"]])
    feeder_id = await _connect(api, teacher, parent)

    accepted_bid = await _invite(api, teacher, parent, me["id"], 2, ["venmo"])
    answer = await api.post(f"/v1/bookings/{accepted_bid}/accept-invite", headers=_new(phone), json={"method": "venmo", "sent": True})
    assert answer.status_code == 200, answer.text[:300]

    paid_bid = await _invite(api, teacher, parent, me["id"], 3, ["card"])
    answer = await api.post(f"/v1/bookings/{paid_bid}/accept-invite", headers=_new(phone), json={"method": "card"})
    assert answer.status_code == 200, answer.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", answer.json()["checkoutUrl"]).group(1)
    open_checkout = await _thread(api, phone)
    assert [i for i in open_checkout["open"] if i["id"] == f"invite:{paid_bid}"] != []
    assert [i for i in open_checkout["done"] if i["id"] == f"invite:{paid_bid}"] == []
    paid = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert paid.status_code == 200, paid.text[:300]

    declined_bid = await _invite(api, teacher, parent, me["id"], 11, ["venmo"])
    refused = await api.post(f"/v1/bookings/{declined_bid}/decline-invite", headers=_new(phone), json={})
    assert refused.status_code == 200, refused.text[:300]

    cancelled_bid = await _invite(api, teacher, parent, me["id"], 12, ["venmo"])
    cancelled = await api.post(f"/v1/bookings/{cancelled_bid}/cancel", headers=_new(coach), json={})
    assert cancelled.status_code == 200, cancelled.text[:300]

    expired_bid = await _invite(api, teacher, parent, me["id"], 13, ["venmo"])
    await db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '1 hour' WHERE id = $1", [expired_bid])
    assert await expire_holds(db.db) >= 1

    unpaid_bid = await _invite(api, teacher, parent, me["id"], 17, ["card"])
    answer = await api.post(f"/v1/bookings/{unpaid_bid}/accept-invite", headers=_new(phone), json={"method": "card"})
    assert answer.status_code == 200, answer.text[:300]
    assert answer.json()["checkoutUrl"] is not None
    await db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '1 hour' WHERE id = $1", [unpaid_bid])
    assert await expire_holds(db.db) >= 1

    camp_rid, _, _ = await _camp_invite(api, teacher, parent, me["id"])
    uninvited = await api.post(f"/v1/host/registrations/{camp_rid}/cancel-invite", headers=_new(coach), json={})
    assert uninvited.status_code in (200, 201), uninvited.text[:300]

    junior_parent = await world.player("Dave Kim")
    junior_phone = await on_the_phone(junior_parent)
    sam = await world.junior(junior_parent, "Sam Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'beginner' WHERE id = $1", [sam["id"]])
    await _connect(api, teacher, junior_parent, feeder_id, [sam["id"]])
    blocked_bid = await _invite(api, teacher, junior_parent, sam["id"], 16, ["venmo"])
    blocked_rid, _, _ = await _camp_invite(api, teacher, junior_parent, sam["id"])
    thread_id = await direct_thread(db.db, teacher["providerId"], junior_parent["userId"])
    blocked = await api.put(f"/v1/threads/{thread_id}/block", headers=_new(junior_phone))
    assert blocked.status_code == 204, blocked.text[:300]

    again_bid = await _invite(api, teacher, parent, me["id"], 15, ["card"])
    answer = await api.post(f"/v1/bookings/{again_bid}/accept-invite", headers=_new(phone), json={"method": "card"})
    assert answer.status_code == 200, answer.text[:300]
    again_payment = re.search(r"id=(pay_[0-9a-f]+)", answer.json()["checkoutUrl"]).group(1)
    twice = await api.post("/api/dev/simulate", json={"action": "checkout", "id": again_payment})
    assert twice.status_code == 200, twice.text[:300]
    twice_again = await api.post("/api/dev/simulate", json={"action": "checkout", "id": again_payment})
    assert twice_again.status_code == 200, twice_again.text[:300]

    family = await _thread(api, phone, done=True)
    family_done = {i["id"]: i for i in family["done"] if i["id"] in {f"invite:{accepted_bid}", f"invite:{paid_bid}", f"invite:{declined_bid}"}}
    assert {k: v["outcome"] for k, v in family_done.items()} == {
        f"invite:{accepted_bid}": "Accepted the lesson with Alex",
        f"invite:{paid_bid}": "Paid Alex $93",
        f"invite:{declined_bid}": "Declined the invite from Alex",
    }
    assert all(v["path"] == f"/b/{k.split(':', 1)[1]}" for k, v in family_done.items())
    ended = _only_done(family, f"invite:{cancelled_bid}")
    assert ended["outcome"] == "Alex cancelled this invite" and ended["actions"] == []
    [lesson] = await db.db.query("SELECT s.starts_at FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.id = $1", [cancelled_bid])
    day = lesson["starts_at"].astimezone(ZoneInfo("America/Los_Angeles"))
    assert ended["context"] == f"{day:%a, %b} {day.day}, 6:00 PM"
    assert _only_done(family, f"invite:{expired_bid}")["outcome"] == "This invite expired"
    assert _only_done(family, f"invite:{unpaid_bid}")["outcome"] == "This invite expired"
    camp_ended = _only_done(family, f"event_invite:{camp_rid}")
    assert camp_ended["outcome"] == "Alex cancelled this invite"

    juniors = await _thread(api, junior_phone, done=True)
    sam_lesson = _only_done(juniors, f"invite:{blocked_bid}")
    sam_camp = _only_done(juniors, f"event_invite:{blocked_rid}")
    assert sam_lesson["outcome"] == "This invite is no longer available"
    assert sam_camp["outcome"] == "This invite is no longer available"
    assert "Sam" not in sam_lesson["title"] + sam_lesson["outcome"] + sam_lesson["detail"]
    assert "Sam" not in sam_camp["title"] + sam_camp["outcome"] + sam_camp["detail"]

    side = await _thread(api, coach, done=True)
    assert _only_done(side, f"invite:{accepted_bid}")["outcome"] == "Maya accepted"
    assert _only_done(side, f"invite:{paid_bid}")["outcome"] == "Maya accepted"
    assert _only_done(side, f"invite:{declined_bid}")["outcome"] == "Maya declined"
    assert _only_done(side, f"invite:{cancelled_bid}")["outcome"] == "You cancelled this invite"
    assert _only_done(side, f"invite:{expired_bid}")["outcome"] == "This invite expired"
    assert _only_done(side, f"invite:{unpaid_bid}")["outcome"] == "This invite expired"
    assert _only_done(side, f"event_invite:{camp_rid}")["outcome"] == "You cancelled this invite"
    sam_coach_lesson = _only_done(side, f"invite:{blocked_bid}")
    sam_coach_camp = _only_done(side, f"event_invite:{blocked_rid}")
    assert sam_coach_lesson["outcome"] == "This invite is no longer available"
    assert sam_coach_camp["outcome"] == "This invite is no longer available"
    assert "Sam" not in sam_coach_lesson["title"] + sam_coach_lesson["outcome"] + sam_coach_lesson["detail"]

    again = [i for i in family["done"] if i["id"] == f"invite:{again_bid}"]
    assert len(again) == 1 and again[0]["outcome"] == "Paid Alex $93"


async def test_blocked_camp_invite_frees_the_spot_for_the_waitlist(api: httpx.AsyncClient, database: db.Db) -> None:
    from app.domains.chat.service.threads import direct_thread

    teacher = await _verified_coach(api)
    dave = await world.player("Dave Kim")
    sam = await world.junior(dave, "Sam Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'beginner' WHERE id = $1", [sam["id"]])
    feeder_id = await _connect(api, teacher, dave, None, [sam["id"]])
    invited_rid, event_id, option_id = await _camp_invite(api, teacher, dave, sam["id"], 1)
    eve = await world.player("Eve Park")
    await _connect(api, teacher, eve, feeder_id)
    [eve_player] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [eve["userId"]])
    second = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=_new(await on_the_phone(eve)),
        json={"optionId": option_id, "playerId": eve_player["id"], "photoConsent": True},
    )
    assert second.status_code == 201, second.text[:300]
    assert second.json()["registration"]["status"] == "waitlisted"
    thread_id = await direct_thread(db.db, teacher["providerId"], dave["userId"])
    blocked = await api.put(f"/v1/threads/{thread_id}/block", headers=_new(await on_the_phone(dave)))
    assert blocked.status_code == 204, blocked.text[:300]
    look = "SELECT status, payment_status AS pay, price_cents AS cents FROM event_registrations WHERE id = $1"
    [first] = await db.db.query(look, [invited_rid])
    [next_up] = await db.db.query(look, [second.json()["registration"]["id"]])
    assert (first["status"], tuple(next_up.values())) == ("expired", ("invited", "none", 5000))
    taken = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=_new(await on_the_phone(eve)),
        json={"optionId": option_id, "playerId": eve_player["id"], "photoConsent": True, "method": "cash"},
    )
    assert taken.status_code == 201, taken.text[:300]
    [next_up] = await db.db.query(look, [second.json()["registration"]["id"]])
    assert tuple(next_up.values()) == ("confirmed", "due", 5000)
