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


async def _session_ids(offering_id: str) -> list[str]:
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [offering_id])
    return [row["id"] for row in rows]


async def _ask_change(
    api: httpx.AsyncClient,
    teacher,
    session_id: str,
    start_time: str | None = "19:00",
    if_declined: str | None = "keep",
    wish_extra: dict | None = None,
    **extra,
) -> str:
    coach = await on_the_phone(teacher)
    wish: dict = {"sessionId": session_id, **({"startTime": start_time} if start_time else {}), **(wish_extra or {})}
    glimpse = await api.post("/v1/coach/move-preview", headers=coach, json={"wish": wish})
    assert glimpse.status_code == 200, glimpse.text[:300]
    body: dict = {"wish": wish, "version": glimpse.json()["version"], "reasonKey": "court_availability", **extra}
    if if_declined is not None:
        body["ifDeclined"] = if_declined
    asked = await api.post("/v1/coach/move-requests", headers=_new(coach), json=body)
    assert asked.status_code == 201, asked.text[:300]
    return asked.json()["card"]["changeId"]


async def _thread(api: httpx.AsyncClient, phone: dict[str, str], done: bool = False) -> dict:
    query = "?includeDone=true" if done else ""
    answer = await api.get(f"/v1/todo/thread{query}", headers=phone)
    assert answer.status_code == 200, answer.text[:300]
    return answer.json()


async def test_move_request_item_has_all_fields(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="private", capacity=1)
    session_id = (await _session_ids(lesson["offering"]["id"]))[0]
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": session_id})
    assert made.status_code == 201, made.text[:300]
    change_id = await _ask_change(api, teacher, session_id)
    card = (await api.get(f"/v1/move-requests/{change_id}", headers=phone)).json()
    thread = await _thread(api, phone)
    [item] = [i for i in thread["open"] if i["id"] == f"move_request:{change_id}"]
    assert (item["kind"], item["group"]) == ("move_request", "reply")
    assert item["dueAt"] == card["answerBy"] and item["dueSoon"] is False
    assert item["change"] == card
    assert len(item["days"]) == 1 and set(item["days"][0]) == {"date", "label", "changed"}
    assert item["days"][0]["changed"] is False and "changed" not in item
    listed = await api.get("/v1/todo", headers=phone)
    assert listed.status_code == 200, listed.text[:300]
    [line] = [c for c in listed.json()["cards"] if c["id"] == f"move_request:{change_id}"]
    assert line["text"] == "Alex asks to change the time."
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    assert item["people"] == [{"playerId": me["id"], "name": "Maya Chen"}]
    assert (item["sessionKind"], item["reason"]) == ("lesson", {"key": "court_availability", "label": "Court availability"})
    assert item["allowed"] == ["accept", "decline"]
    accept, decline = item["actions"]
    assert (accept["key"], accept["request"]["method"], accept["request"]["path"]) == ("accept", "POST", f"/v1/move-requests/{change_id}/answers")
    assert accept["request"]["body"] == {"version": card["version"], "answers": [{"playerId": me["id"], "choice": "yes"}]}
    assert (decline["key"], decline["request"]["path"]) == ("decline", f"/v1/move-requests/{change_id}/answers")
    assert decline["confirm"] is None


async def test_accept_moves_item_to_done(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="private", capacity=1)
    session_id = (await _session_ids(lesson["offering"]["id"]))[0]
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": session_id})
    assert made.status_code == 201, made.text[:300]
    change_id = await _ask_change(api, teacher, session_id)
    thread = await _thread(api, phone)
    [item] = [i for i in thread["open"] if i["id"] == f"move_request:{change_id}"]
    accept = next(a for a in item["actions"] if a["key"] == "accept")
    done = await api.post(accept["request"]["path"], headers=_new(phone), json=accept["request"]["body"])
    assert done.status_code == 200, done.text[:300]
    again = await _thread(api, phone)
    assert [i for i in again["open"] if i["id"] == f"move_request:{change_id}"] == []
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    full = await _thread(api, phone, done=True)
    [finished] = [i for i in full["done"] if i["id"] == f"move_request:{change_id}:{me['id']}"]
    assert finished["state"] == "done" and finished["outcome"].startswith("You accepted")


async def test_two_children_get_answer_each(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Dave Kim")
    phone = await on_the_phone(parent)
    noah = await world.junior(parent, "Noah Kim", 2015)
    leo = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'beginner' WHERE id = ANY($1)", [[noah["id"], leo["id"]]])
    lesson = await world.lesson(teacher, kind="group", capacity=6, audience="all")
    session_id = (await _session_ids(lesson["offering"]["id"]))[0]
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": session_id, "playerIds": [noah["id"], leo["id"]]})
    assert made.status_code == 201, made.text[:300]
    change_id = await _ask_change(api, teacher, session_id, if_declined=None)
    card = (await api.get(f"/v1/move-requests/{change_id}", headers=phone)).json()
    thread = await _thread(api, phone)
    [item] = [i for i in thread["open"] if i["id"] == f"move_request:{change_id}"]
    assert [p["playerId"] for p in item["people"]] == [p["playerId"] for p in card["players"]]
    [action] = item["actions"]
    assert (action["key"], action["label"], action["path"]) == ("answerEach", "Answer for each child", f"/moves/{change_id}/answers")
    assert item["allowed"] == ["answerEach"]


async def test_several_dates_get_review_dates(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    first_lesson = await world.lesson(teacher, kind="group", capacity=6, audience="all")
    second_lesson = await world.lesson(teacher, kind="group", capacity=6, audience="all", startDate=world.in_days(3))
    first = (await _session_ids(first_lesson["offering"]["id"]))[0]
    second = (await _session_ids(second_lesson["offering"]["id"]))[0]
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": first})
    assert made.status_code == 201, made.text[:300]
    change_id = await _ask_change(api, teacher, first, if_declined=None)
    [mine] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1", [first])
    other = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": second})
    assert other.status_code == 201, other.text[:300]
    await db.db.query(
        "INSERT INTO move_dates (id, change_id, session_id, changes, old_starts_at, old_ends_at, new_starts_at, new_ends_at)"
        " SELECT 'mvd_' || substr(md5(random()::text), 1, 8), $1, $2, changes, old_starts_at, old_ends_at, new_starts_at, new_ends_at"
        " FROM move_dates WHERE change_id = $1 LIMIT 1",
        [change_id, second],
    )
    thread = await _thread(api, phone)
    [item] = [i for i in thread["open"] if i["id"] == f"move_request:{change_id}"]
    assert len(item["days"]) == 2
    [action] = item["actions"]
    assert action["key"] == "reviewDates" and action["label"] == "Review 2 dates"
    assert action["path"] == f"/b/{mine['id']}"
    assert item["allowed"] == ["reviewDates"]


async def test_class_decline_opens_the_sheet(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Dave Kim")
    phone = await on_the_phone(parent)
    junior = await world.junior(parent, "Noah Kim", 2015)
    await db.db.query("UPDATE players SET tier = 'beginner' WHERE id = $1", [junior["id"]])
    lesson = await world.lesson(teacher, kind="group", capacity=6, audience="all")
    session_id = (await _session_ids(lesson["offering"]["id"]))[0]
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": session_id, "playerIds": [junior["id"]]})
    assert made.status_code == 201, made.text[:300]
    change_id = await _ask_change(api, teacher, session_id, if_declined=None)
    thread = await _thread(api, phone)
    [item] = [i for i in thread["open"] if i["id"] == f"move_request:{change_id}"]
    accept, decline = item["actions"]
    assert accept["key"] == "accept" and accept["request"] is not None
    assert (decline["key"], decline["request"], decline["path"]) == ("decline", None, f"/moves/{change_id}/answers")


async def test_include_done_gates_done_items(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="private", capacity=1)
    session_id = (await _session_ids(lesson["offering"]["id"]))[0]
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": session_id})
    assert made.status_code == 201, made.text[:300]
    change_id = await _ask_change(api, teacher, session_id)
    thread = await _thread(api, phone)
    [item] = [i for i in thread["open"] if i["id"] == f"move_request:{change_id}"]
    accept = next(a for a in item["actions"] if a["key"] == "accept")
    done = await api.post(accept["request"]["path"], headers=_new(phone), json=accept["request"]["body"])
    assert done.status_code == 200, done.text[:300]
    assert len((await _thread(api, phone))["done"]) == 1
    without = await api.get("/v1/todo/thread?includeDone=false", headers=phone)
    assert (without.status_code, without.json()["done"]) == (200, [])
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    item_id = f"move_request:{change_id}:{me['id']}"
    finished = await api.get(f"/v1/todo/items/{item_id}", headers=phone)
    assert (finished.status_code, finished.json()["state"]) == (200, "done")
    assert (await api.get(f"/v1/todo/items/{item_id}?includeDone=false", headers=phone)).status_code == 404


async def test_due_soon_comes_first(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    first = await world.lesson(teacher, kind="private", capacity=1, title="First", startDate=world.in_days(2))
    second = await world.lesson(teacher, kind="private", capacity=1, title="Second", startDate=world.in_days(3))
    first_sid = (await _session_ids(first["offering"]["id"]))[0]
    second_sid = (await _session_ids(second["offering"]["id"]))[0]
    for sid in (first_sid, second_sid):
        made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": sid})
        assert made.status_code == 201, made.text[:300]
    early = await _ask_change(api, teacher, first_sid)
    late = await _ask_change(api, teacher, second_sid)
    await db.db.query("UPDATE move_changes SET answer_by = now() + interval '2 hours' WHERE id = $1", [late])
    thread = await _thread(api, phone)
    moves = [i for i in thread["open"] if i["kind"] == "move_request"]
    assert [i["id"] for i in moves] == [f"move_request:{late}", f"move_request:{early}"]
    assert [i["dueSoon"] for i in moves] == [True, False]


async def test_card_only_bill_has_no_i_paid(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach(api)
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["card"])
    session_id = (await _session_ids(lesson["offering"]["id"]))[0]
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": session_id, "method": "card"})
    assert made.status_code == 201, made.text[:300]
    bid = made.json()["booking"]["id"]
    await db.db.query("UPDATE bookings SET status = 'confirmed', payment_status = 'failed', charge_failed_at = now() WHERE id = $1", [bid])
    await db.db.query("UPDATE payments SET status = 'canceled' WHERE booking_id = $1", [bid])
    thread = await _thread(api, phone)
    [item] = [i for i in thread["open"] if i["id"] == f"pay:{made.json()['booking']['id']}"]
    assert item["group"] == "pay" and item["allowed"] == ["pay"]
    [action] = item["actions"]
    assert (action["key"], action["request"]["path"]) == ("pay", f"/v1/bookings/{made.json()['booking']['id']}/pay-balance")


async def test_cash_only_bill_has_pay_link_and_no_i_paid(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["cash"])
    session_id = (await _session_ids(lesson["offering"]["id"]))[0]
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": session_id, "method": "cash"})
    assert made.status_code == 201, made.text[:300]
    thread = await _thread(api, phone)
    [item] = [i for i in thread["open"] if i["kind"] == "pay"]
    assert item["group"] == "pay" and item["allowed"] == ["pay"]
    [pay] = item["actions"]
    assert (pay["key"], pay["label"], pay["request"]) == ("pay", "Pay", None)
    assert pay["path"] is not None
    refused = await api.post(f"/v1/bookings/{made.json()['booking']['id']}/mark-sent", headers=_new(phone), json={"method": "cash", "seenAmountCents": 9000})
    assert refused.status_code == 422, refused.text[:200]


async def test_venmo_bill_has_pay_link_and_i_paid(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    await db.db.query("UPDATE providers SET venmo_handle = 'alexrivera' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["venmo"])
    session_id = (await _session_ids(lesson["offering"]["id"]))[0]
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": session_id, "method": "venmo"})
    assert made.status_code == 201, made.text[:300]
    thread = await _thread(api, phone)
    [item] = [i for i in thread["open"] if i["kind"] == "pay"]
    assert item["group"] == "pay" and item["allowed"] == ["pay", "iPaid"]
    pay, ipaid = item["actions"]
    assert (pay["key"], pay["request"]) == ("pay", None)
    assert (ipaid["key"], ipaid["label"], ipaid["request"]["path"]) == ("iPaid", "I paid", f"/v1/bookings/{made.json()['booking']['id']}/mark-sent")
    assert ipaid["request"]["body"]["method"] == "venmo"


async def test_failed_card_charge_bills_first_direct_way(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach(api)
    await db.db.query("UPDATE providers SET venmo_handle = 'alexrivera' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["card", "venmo"])
    session_id = (await _session_ids(lesson["offering"]["id"]))[0]
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": session_id, "method": "card"})
    assert made.status_code == 201, made.text[:300]
    bid = made.json()["booking"]["id"]
    await db.db.query("UPDATE bookings SET status = 'confirmed', payment_status = 'failed', charge_failed_at = now() WHERE id = $1", [bid])
    await db.db.query("UPDATE payments SET status = 'canceled' WHERE booking_id = $1", [bid])
    thread = await _thread(api, phone)
    [item] = [i for i in thread["open"] if i["id"] == f"pay:{bid}"]
    assert item["allowed"] == ["pay", "iPaid"]
    pay, ipaid = item["actions"]
    assert pay["request"] is None and pay["path"] is not None
    assert ipaid["request"]["body"]["method"] == "venmo"
    assert ipaid["input"] == {"bookingId": bid, "method": "venmo"}


async def test_held_bill_has_only_pay_to_checkout(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach(api)
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["card"])
    session_id = (await _session_ids(lesson["offering"]["id"]))[0]
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": session_id, "method": "card"})
    assert made.status_code == 201, made.text[:300]
    bid = made.json()["booking"]["id"]
    await db.db.query("UPDATE bookings SET status = 'held', payment_status = 'due', hold_expires_at = now() + interval '1 hour' WHERE id = $1", [bid])
    await db.db.query(
        "INSERT INTO payments (id, provider_id, payer_user_id, purpose, booking_id, amount_cents, mode, status, processor, idempotency_key)"
        " VALUES ($1, $2, $3, 'booking', $4, 9000, 'checkout', 'pending', 'dev', $1)",
        [f"pmt_held_{bid[-8:]}", teacher["providerId"], parent["userId"], bid],
    )
    thread = await _thread(api, phone)
    [item] = [i for i in thread["open"] if i["id"] == f"pay:{bid}"]
    assert item["allowed"] == ["pay"]
    [action] = item["actions"]
    assert (action["key"], action["request"]["path"]) == ("pay", f"/v1/bookings/{bid}/checkout")


async def test_offered_spot_has_no_bill(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["cash"])
    session_id = (await _session_ids(lesson["offering"]["id"]))[0]
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": session_id, "method": "cash"})
    assert made.status_code == 201, made.text[:300]
    bid = made.json()["booking"]["id"]
    await db.db.query("UPDATE bookings SET status = 'offered', payment_status = 'due', offer_expires_at = now() + interval '1 day' WHERE id = $1", [bid])
    thread = await _thread(api, phone)
    assert [i for i in thread["open"] if i["id"] == f"pay:{bid}"] == []
    assert [i for i in thread["open"] if i["kind"] == "offer"] != []


async def test_place_only_change_says_the_place(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="private", capacity=1)
    session_id = (await _session_ids(lesson["offering"]["id"]))[0]
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": session_id})
    assert made.status_code == 201, made.text[:300]
    coach = await on_the_phone(teacher)
    court = await api.post("/v1/coach/courts", headers=_new(coach), json={"name": "Far Court"})
    assert court.status_code == 201, court.text[:300]
    change_id = await _ask_change(api, teacher, session_id, start_time=None, wish_extra={"place": {"courtId": court.json()["id"]}})
    thread = await _thread(api, phone)
    [item] = [i for i in thread["open"] if i["id"] == f"move_request:{change_id}"]
    assert item["days"][0]["changed"] is False
    listed = await api.get("/v1/todo", headers=phone)
    assert listed.status_code == 200, listed.text[:300]
    [card] = [c for c in listed.json()["cards"] if c["id"] == f"move_request:{change_id}"]
    assert card["text"] == "Alex asks to change the place."


async def test_semi_private_done_title_is_group_lesson(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="semi_private", capacity=2, audience="all")
    session_id = (await _session_ids(lesson["offering"]["id"]))[0]
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": session_id})
    assert made.status_code == 201, made.text[:300]
    change_id = await _ask_change(api, teacher, session_id, if_declined=None)
    thread = await _thread(api, phone)
    [item] = [i for i in thread["open"] if i["id"] == f"move_request:{change_id}"]
    accept = next(a for a in item["actions"] if a["key"] == "accept")
    done = await api.post(accept["request"]["path"], headers=_new(phone), json=accept["request"]["body"])
    assert done.status_code == 200, done.text[:300]
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    full = await _thread(api, phone, done=True)
    [finished] = [i for i in full["done"] if i["id"] == f"move_request:{change_id}:{me['id']}"]
    assert finished["title"] == "Alex asked to move a group lesson"


async def test_cross_day_change_marks_day_changed(api: httpx.AsyncClient, database: db.Db) -> None:
    from datetime import timedelta

    teacher = await _verified_coach()
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="private", capacity=1)
    session_id = (await _session_ids(lesson["offering"]["id"]))[0]
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": session_id})
    assert made.status_code == 201, made.text[:300]
    [session] = await db.db.query('SELECT s.starts_at AS "startsAt" FROM sessions s WHERE s.id = $1', [session_id])
    morrow = (session["startsAt"].date() + timedelta(days=1)).isoformat()
    change_id = await _ask_change(api, teacher, session_id, wish_extra={"date": morrow})
    thread = await _thread(api, phone)
    [item] = [i for i in thread["open"] if i["id"] == f"move_request:{change_id}"]
    assert item["days"][0]["changed"] is True
