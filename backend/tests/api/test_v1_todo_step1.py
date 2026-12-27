from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


def _item(**over) -> dict:
    base: dict = {
        "orderId": None,
        "dueText": None,
        "bookingId": "bkg_x",
        "registrationId": None,
        "playerName": "Maya Chen",
        "title": "Private",
        "whenText": "soon",
        "amountCents": 9000,
        "amountText": "$90",
        "howText": None,
        "link": "/b/bkg_x",
        "method": None,
        "names": "Maya",
        "whose": "",
        "atCourt": False,
        "coachName": "Alex Rivera",
        "note": None,
        "waiting": False,
        "cardFailed": False,
        "feeKind": None,
        "reported": False,
        "held": False,
        "acceptedMethods": [],
        "dueAt": None,
    }
    base.update(over)
    return base


def test_method_less_bill_with_one_way_names_it() -> None:
    from app.domains.todo.service.pay_items import pay_actions

    [pay, ipaid] = pay_actions(_item(acceptedMethods=["card", "venmo"]))  # type: ignore[arg-type]
    assert (pay["key"], pay["request"]) == ("pay", None)
    assert ipaid["request"]["body"] == {"method": "venmo", "seenAmountCents": 9000}


def test_method_less_bill_with_two_ways_asks_the_app() -> None:
    from app.domains.todo.service.pay_items import pay_actions

    [pay, ipaid] = pay_actions(_item(acceptedMethods=["card", "venmo", "zelle"]))  # type: ignore[arg-type]
    assert pay["key"] == "pay"
    assert "method" not in ipaid["request"]["body"] and ipaid["request"]["body"] == {"seenAmountCents": 9000}


def test_method_less_bill_with_card_only_has_no_i_paid() -> None:
    from app.domains.todo.service.pay_items import pay_actions

    [pay] = pay_actions(_item(acceptedMethods=["card"]))  # type: ignore[arg-type]
    assert pay["key"] == "pay"


async def _verified_coach():
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    return teacher


async def _session_id(offering_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    return row["id"]


async def _thread(api: httpx.AsyncClient, phone: dict[str, str], done: bool = False) -> dict:
    query = "?includeDone=false" if not done else ""
    answer = await api.get(f"/v1/todo/thread{query}", headers=phone)
    assert answer.status_code == 200, answer.text[:300]
    return answer.json()


async def test_pay_item_has_payee_amount_due(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    await db.db.query("UPDATE providers SET venmo_handle = 'alexrivera' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["venmo"])
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": await _session_id(lesson["offering"]["id"]), "method": "venmo"})
    assert made.status_code == 201, made.text[:300]
    thread = await _thread(api, phone)
    [item] = [i for i in thread["open"] if i["kind"] == "pay"]
    assert item["amount"] == {"text": "$90", "cents": 9000}
    assert item["payee"]["name"] == "Alex" and "photoUrl" in item["payee"]
    assert item["dueAt"] is not None and isinstance(item["dueSoon"], bool)


async def _requested_booking(api: httpx.AsyncClient, teacher, parent: dict) -> str:
    phone = await on_the_phone(parent)
    await db.db.query("UPDATE players SET tier = 'beginner' WHERE user_id = $1", [parent["userId"]])
    lesson = await world.lesson(teacher, kind="group", capacity=6, audience="all", priceCents=4500, methods=["cash"], levelTiers=["intermediate"])
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": await _session_id(lesson["offering"]["id"]), "method": "cash"})
    assert made.status_code == 201, made.text[:300]
    assert made.json()["booking"]["status"] == "requested", made.text[:300]
    return made.json()["booking"]["id"]


async def test_join_request_item_has_join_and_waitlist(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Ken Watanabe")
    bid = await _requested_booking(api, teacher, parent)
    thread = await _thread(api, await on_the_phone(teacher))
    [item] = [i for i in thread["open"] if i["id"] == f"request:{bid}"]
    assert (item["kind"], item["group"]) == ("join_request", "reply")
    join = item["join"]
    assert (join["requestId"], join["state"]) == (bid, "open")
    assert join["allowed"] == ["accept", "add_to_waitlist", "decline"] and join["version"]
    assert (join["player"]["level"], join["klass"]["spotsLeft"]) != (None, None)
    assert item["allowed"] == ["accept", "add_to_waitlist", "decline"]
    by_key = {a["key"]: a for a in item["actions"]}
    assert by_key["accept"]["request"] == {"method": "POST", "path": f"/v1/coach/join-requests/{bid}/accept", "body": {"version": join["version"]}}
    assert by_key["add_to_waitlist"]["request"]["path"] == f"/v1/coach/join-requests/{bid}/add-to-waitlist"
    assert by_key["decline"]["request"]["body"] == {"version": join["version"]} and by_key["decline"]["confirm"] is not None


async def test_join_accept_lands_in_done(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    coach = await on_the_phone(teacher)
    parent = await world.player("Ken Watanabe")
    bid = await _requested_booking(api, teacher, parent)
    thread = await _thread(api, coach)
    [item] = [i for i in thread["open"] if i["id"] == f"request:{bid}"]
    accept = next(a for a in item["actions"] if a["key"] == "accept")
    done = await api.post(accept["request"]["path"], headers=_new(coach), json=accept["request"]["body"])
    assert done.status_code == 200, done.text[:300]
    full = await _thread(api, coach, done=True)
    [finished] = [i for i in full["done"] if i["id"] == f"request:{bid}"]
    assert finished["outcome"] == "Let Ken in"


async def test_join_waitlist_lands_in_done(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    coach = await on_the_phone(teacher)
    parent = await world.player("Ken Watanabe")
    bid = await _requested_booking(api, teacher, parent)
    thread = await _thread(api, coach)
    [item] = [i for i in thread["open"] if i["id"] == f"request:{bid}"]
    waitlist = next(a for a in item["actions"] if a["key"] == "add_to_waitlist")
    done = await api.post(waitlist["request"]["path"], headers=_new(coach), json=waitlist["request"]["body"])
    assert done.status_code == 200, done.text[:300]
    full = await _thread(api, coach, done=True)
    [finished] = [i for i in full["done"] if i["id"] == f"request:{bid}"]
    assert finished["outcome"] == "Added Ken to the waitlist."


async def test_join_decline_lands_in_done(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    coach = await on_the_phone(teacher)
    parent = await world.player("Ken Watanabe")
    bid = await _requested_booking(api, teacher, parent)
    thread = await _thread(api, coach)
    [item] = [i for i in thread["open"] if i["id"] == f"request:{bid}"]
    decline = next(a for a in item["actions"] if a["key"] == "decline")
    done = await api.post(decline["request"]["path"], headers=_new(coach), json=decline["request"]["body"])
    assert done.status_code == 200, done.text[:300]
    full = await _thread(api, coach, done=True)
    [finished] = [i for i in full["done"] if i["id"] == f"request:{bid}"]
    assert finished["outcome"] == "Declined Ken’s request"


async def _family_ask(api: httpx.AsyncClient, teacher, parent: dict, booking_id: str, if_declined: str = "keep") -> str:
    phone = await on_the_phone(parent)
    targets = await api.get(f"/v1/bookings/{booking_id}/move-targets", headers=phone)
    assert targets.status_code == 200, targets.text[:300]
    body = targets.json()
    assert body["times"], body
    asked = await api.post(
        f"/v1/bookings/{booking_id}/move-requests",
        headers=_new(phone),
        json={"version": body["version"], "time": body["times"][0]["ref"], "reasonKey": "work_school", "ifDeclined": if_declined},
    )
    assert asked.status_code == 201, asked.text[:300]
    return asked.json()["changeId"]


async def _private_booking(api: httpx.AsyncClient, teacher, parent: dict, days: list[int] | None = None) -> str:
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="private", capacity=1, repeatWeekdays=days or [1, 3])
    [session_id] = [
        r["id"] for r in await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    ]
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": session_id})
    assert made.status_code == 201, made.text[:300]
    return made.json()["booking"]["id"]


async def test_coach_move_ask_item(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya Chen")
    bid = await _private_booking(api, teacher, parent)
    change_id = await _family_ask(api, teacher, parent, bid)
    thread = await _thread(api, await on_the_phone(teacher))
    [item] = [i for i in thread["open"] if i["id"] == f"move_ask:{change_id}"]
    assert (item["kind"], item["group"]) == ("move_ask", "reply")
    assert item["change"]["changeId"] == change_id and item["change"]["askedBy"] == "player"
    assert item["allowed"] == ["accept", "decline"] and item["dueAt"] is not None and len(item["days"]) == 1
    by_key = {a["key"]: a for a in item["actions"]}
    assert by_key["accept"]["request"]["path"] == f"/v1/coach/move-requests/{change_id}/answer"
    assert by_key["accept"]["request"]["body"] == {"version": item["change"]["version"], "choice": "yes"}
    assert by_key["decline"]["confirm"] is None


async def test_coach_move_accept_lands_in_done(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    coach = await on_the_phone(teacher)
    parent = await world.player("Maya Chen")
    bid = await _private_booking(api, teacher, parent)
    change_id = await _family_ask(api, teacher, parent, bid)
    thread = await _thread(api, coach)
    [item] = [i for i in thread["open"] if i["id"] == f"move_ask:{change_id}"]
    accept = next(a for a in item["actions"] if a["key"] == "accept")
    done = await api.post(accept["request"]["path"], headers=_new(coach), json=accept["request"]["body"])
    assert done.status_code == 200, done.text[:300]
    full = await _thread(api, coach, done=True)
    [finished] = [i for i in full["done"] if i["id"] == f"move_ask:{change_id}"]
    assert finished["outcome"].startswith("You accepted. Now ")


async def test_coach_move_decline_keep_and_cancel(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    coach = await on_the_phone(teacher)
    parent = await world.player("Maya Chen")
    keep_bid = await _private_booking(api, teacher, parent)
    keep_id = await _family_ask(api, teacher, parent, keep_bid, "keep")
    cancel_bid = await _private_booking(api, teacher, parent, [2, 4])
    cancel_id = await _family_ask(api, teacher, parent, cancel_bid, "cancel")
    thread = await _thread(api, coach)
    [keep] = [i for i in thread["open"] if i["id"] == f"move_ask:{keep_id}"]
    [cancel] = [i for i in thread["open"] if i["id"] == f"move_ask:{cancel_id}"]
    cancel_decline = next(a for a in cancel["actions"] if a["key"] == "decline")
    assert cancel_decline["confirm"]["confirmLabel"] == "Decline and cancel lesson"
    assert cancel_decline["confirm"]["text"].startswith("Maya chose to cancel if the new time doesn’t work.")
    assert "isn’t charged. Anything already paid is refunded." in cancel_decline["confirm"]["text"]
    for item in (keep, cancel):
        decline = next(a for a in item["actions"] if a["key"] == "decline")
        done = await api.post(decline["request"]["path"], headers=_new(coach), json=decline["request"]["body"])
        assert done.status_code == 200, done.text[:300]
    full = await _thread(api, coach, done=True)
    [kept] = [i for i in full["done"] if i["id"] == f"move_ask:{keep_id}"]
    [gone] = [i for i in full["done"] if i["id"] == f"move_ask:{cancel_id}"]
    assert "It stays at " in kept["outcome"] and gone["outcome"] == "You declined. The lesson is cancelled."


async def test_join_review_item_after_price_change(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya Chen")
    bid = await _requested_booking(api, teacher, parent)
    phone = await on_the_phone(parent)
    thread = await _thread(api, phone)
    assert [i for i in thread["open"] if i["kind"] == "join_review"] == []
    await db.db.query("UPDATE bookings SET seen_price_cents = 4500 WHERE id = $1", [bid])
    [s] = await db.db.query("SELECT session_id FROM bookings WHERE id = $1", [bid])
    await db.db.query("UPDATE sessions SET price_cents = 6000 WHERE id = $1", [s["session_id"]])
    changed = await _thread(api, phone)
    [item] = [i for i in changed["open"] if i["id"] == f"join_review:{bid}"]
    assert (item["kind"], item["group"]) == ("join_review", "reply")
    assert item["join"]["changed"] == [{"field": "price", "old": 4500, "new": 6000}]
    assert "review" in item["join"]["allowed"] and item["amount"] == {"text": "$60", "cents": 6000}
    [action] = [a for a in item["actions"] if a["key"] == "review"]
    assert (action["label"], action["path"]) == ("Review", f"/b/{bid}")
    await db.db.query("UPDATE bookings SET seen_price_cents = 6000 WHERE id = $1", [bid])
    seen = await _thread(api, phone)
    assert [i for i in seen["open"] if i["id"] == f"join_review:{bid}"] == []
