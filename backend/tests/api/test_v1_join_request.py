from uuid import uuid4

import httpx

from app.core import db
from app.domains.chat.service.joins import post_join
from tests import world
from tests.api.people import on_the_phone


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _asked() -> tuple:
    teacher = await world.coach("Alex Read")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Maya Read")
    lesson = await world.lesson(teacher, title="Advanced Group", kind="group", audience="adults", capacity=8)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    [mine] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    await world.booked(parent, session["id"], playerIds=[mine["id"]], method="cash")
    [row] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [session["id"], mine["id"]])
    await db.db.query("UPDATE bookings SET status = 'requested' WHERE id = $1", [row["id"]])
    from app.domains.bookings.repo.requests import SNAPSHOT_REQUEST

    await db.db.query(SNAPSHOT_REQUEST, [row["id"]])
    out = await post_join(db.db, row["id"])
    return teacher, parent, row["id"], out["chats"][0]


async def _update(api: httpx.AsyncClient, me: dict, thread_id: str) -> dict:
    read = await api.get(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(me))
    assert read.status_code == 200, read.text[:200]
    updates = [m for m in read.json()["messages"] if m["update"] is not None]
    joins = [m for m in updates if m["update"].get("kind") == "join_request"]
    assert joins and "join" in joins[-1]["update"]
    return joins[-1]["update"]


async def test_join_ask_buttons_and_list_row(api: httpx.AsyncClient) -> None:
    teacher, parent, _request_id, thread_id = await _asked()
    coach_update = await _update(api, teacher, thread_id)
    assert coach_update["action"] == {"label": "View booking", "path": coach_update["action"]["path"]}
    assert coach_update["action"]["path"].startswith("/sessions/")
    family_update = await _update(api, parent, thread_id)
    assert family_update["action"] is None
    listed = (await api.get("/v1/threads", headers=await on_the_phone(teacher))).json()
    [row] = [t for t in listed["items"] if t["id"] == thread_id]
    assert row["lastMessage"] == "Maya Read asked to join Advanced Group."
    listed = (await api.get("/v1/threads", headers=await on_the_phone(parent))).json()
    [row] = [t for t in listed["items"] if t["id"] == thread_id]
    assert row["lastMessage"] == "You asked to join Advanced Group."


async def test_join_answer_buttons(api: httpx.AsyncClient) -> None:
    teacher, parent, request_id, thread_id = await _asked()
    await db.db.query("UPDATE bookings SET status = 'declined' WHERE id = $1", [request_id])
    await post_join(db.db, request_id)
    declined = await _update(api, parent, thread_id)
    assert declined["action"] is None
    coach_declined = await _update(api, teacher, thread_id)
    assert (coach_declined["action"] or {}).get("label") == "View booking"
    await db.db.query("UPDATE bookings SET status = 'confirmed' WHERE id = $1", [request_id])
    await post_join(db.db, request_id)
    read = await api.get(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(parent))
    updates = [m["update"] for m in read.json()["messages"] if m["update"] is not None]
    assert updates[-1]["action"] is not None and updates[-1]["action"]["label"] == "View booking"


async def test_join_card_attaches_fresh_for_both_sides(api: httpx.AsyncClient) -> None:
    teacher, parent, request_id, thread_id = await _asked()
    coach_update = await _update(api, teacher, thread_id)
    assert coach_update["join"]["requestId"] == request_id
    assert coach_update["join"]["state"] == "open"
    assert "accept" in coach_update["join"]["allowed"]
    family_update = await _update(api, parent, thread_id)
    assert family_update["join"]["requestId"] == request_id
    assert "take_back" in family_update["join"]["allowed"]
    await db.db.query("UPDATE bookings SET status = 'declined' WHERE id = $1", [request_id])
    reread = await api.get(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(teacher))
    ask = next(m["update"] for m in reread.json()["messages"] if m["update"] is not None and m["update"].get("kind") == "join_request")
    assert ask["join"]["state"] == "declined"


async def test_join_card_payer_only_for_coach(api: httpx.AsyncClient) -> None:
    teacher, parent, _request_id, thread_id = await _asked()
    coach_card = (await _update(api, teacher, thread_id))["join"]
    assert (coach_card["player"]["payerName"], coach_card["player"]["payerIsOther"]) == ("Maya", False)
    family_card = (await _update(api, parent, thread_id))["join"]
    assert "payerName" not in family_card["player"] and "payerIsOther" not in family_card["player"]


async def test_join_card_payer_names_guardian_for_junior(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Payer")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Payer")
    kid = await world.junior(parent, "Leo Payer", 2016)
    lesson = await world.lesson(teacher, title="Kids Group", kind="group", audience="juniors", capacity=8)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    await world.booked(parent, session["id"], playerIds=[kid["id"]], method="cash")
    [row] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [session["id"], kid["id"]])
    await db.db.query("UPDATE bookings SET status = 'requested' WHERE id = $1", [row["id"]])
    from app.domains.bookings.repo.requests import SNAPSHOT_REQUEST

    await db.db.query(SNAPSHOT_REQUEST, [row["id"]])
    out = await post_join(db.db, row["id"])
    coach_card = (await _update(api, teacher, out["chats"][0]))["join"]
    assert (coach_card["player"]["payerName"], coach_card["player"]["payerIsOther"]) == ("Dave", True)


async def test_lists_and_single_cards_name_the_payer_the_same_way(api: httpx.AsyncClient) -> None:
    from app.domains.bookings.service.request_cards import read_join_card
    from app.domains.bookings.service.requests import read_join_cards

    teacher = await world.coach("Alex Both")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Both")
    kid = await world.junior(parent, "Leo Both", 2016)
    other = await world.player("Maya Both")
    lesson = await world.lesson(teacher, title="Both", kind="group", audience="all", capacity=8)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    await world.booked(parent, session["id"], playerIds=[kid["id"]], method="cash")
    await world.booked(other, session["id"], method="cash")
    ids = [r["id"] for r in await db.db.query("SELECT id FROM bookings WHERE session_id = $1 ORDER BY id", [session["id"]])]
    await db.db.query("UPDATE bookings SET status = 'requested' WHERE id = ANY($1)", [ids])
    listed = await read_join_cards(db.db, ids, "coach")
    for booking_id in ids:
        assert listed[booking_id] == await read_join_card(db.db, booking_id, "coach")
    assert {(c["player"]["name"], c["player"]["payerName"], c["player"]["payerIsOther"]) for c in listed.values()} == {
        ("Leo Both", "Dave", True),
        ("Maya Both", "Maya", False),
    }
    for card in [*(await read_join_cards(db.db, ids, "family")).values(), *[await read_join_card(db.db, i, "family") for i in ids]]:
        assert set(card["player"]) == {"playerId", "name", "level", "levelNote", "photoUrl"}


async def test_join_card_asker_only_for_coach(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Asker")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Asker")
    kid = await world.junior(parent, "Leo Asker", 2016)
    await db.db.query(
        "UPDATE users SET avatar_url = 'https://img.test/dave.png', adult_confirmed_at = now(), onboarded_at = now() WHERE id = $1", [parent["userId"]]
    )
    lesson = await world.lesson(teacher, title="Little Aces", kind="group", audience="juniors", capacity=8)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    await world.booked(parent, session["id"], playerIds=[kid["id"]], method="cash")
    [row] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [session["id"], kid["id"]])
    await db.db.query("UPDATE bookings SET status = 'requested' WHERE id = $1", [row["id"]])
    from app.domains.bookings.repo.requests import SNAPSHOT_REQUEST
    from app.domains.chat.service.joins import post_join

    await db.db.query(SNAPSHOT_REQUEST, [row["id"]])
    out = await post_join(db.db, row["id"])
    coach_card = (await _update(api, teacher, out["chats"][0]))["join"]
    assert (coach_card["player"]["askerName"], coach_card["player"]["askerPhotoUrl"]) == ("Dave Asker", "https://img.test/dave.png")
    family_card = (await _update(api, parent, out["chats"][0]))["join"]
    assert "askerName" not in family_card["player"] and "askerPhotoUrl" not in family_card["player"]


async def test_join_card_photo_is_parents_for_child(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Photo")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Photo")
    kid = await world.junior(parent, "Leo Photo", 2016)
    await db.db.query("UPDATE users SET avatar_url = 'https://img.test/parent.png' WHERE id = $1", [parent["userId"]])
    lesson = await world.lesson(teacher, title="Little Aces", kind="group", audience="juniors", capacity=8)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    await world.booked(parent, session["id"], playerIds=[kid["id"]], method="cash")
    [row] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [session["id"], kid["id"]])
    await db.db.query("UPDATE bookings SET status = 'requested' WHERE id = $1", [row["id"]])
    from app.domains.bookings.repo.requests import SNAPSHOT_REQUEST
    from app.domains.chat.service.joins import post_join

    await db.db.query(SNAPSHOT_REQUEST, [row["id"]])
    out = await post_join(db.db, row["id"])
    assert (await _update(api, teacher, out["chats"][0]))["join"]["player"]["photoUrl"] == "https://img.test/parent.png"


async def _requested(teacher_name: str, parent_name: str, title: str, junior: str | None = None) -> tuple:
    teacher = await world.coach(teacher_name)
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player(parent_name)
    lesson = await world.lesson(teacher, title=title, kind="group", audience="all", capacity=8)
    [session] = await db.db.query("SELECT id, starts_at FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    if junior:
        kid = await world.junior(parent, junior, 2016)
        player_id = kid["id"]
    else:
        [mine] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
        player_id = mine["id"]
    await world.booked(parent, session["id"], playerIds=[player_id], method="cash")
    [row] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [session["id"], player_id])
    await db.db.query("UPDATE bookings SET status = 'requested' WHERE id = $1", [row["id"]])
    from app.domains.bookings.repo.requests import SNAPSHOT_REQUEST

    await db.db.query(SNAPSHOT_REQUEST, [row["id"]])
    return teacher, parent, row["id"], session["starts_at"]


async def _answer(teacher: dict, request_id: str, action: str) -> None:
    from app.domains.bookings.service import request_cards as cards
    from app.domains.bookings.service import requests as req_svc

    card = await cards.read_join_card(db.db, request_id, "coach")
    call = {"accept": req_svc.accept_join_request, "waitlist": req_svc.waitlist_join_request, "decline": req_svc.decline_join_request}[action]
    if action == "accept":
        await call(db.db, request_id, card["version"], False)
    else:
        await call(db.db, request_id, card["version"])


def _day_of(starts_at) -> str:
    from app.shared.time_base import parse, zone_info

    return parse(starts_at).astimezone(zone_info("America/Los_Angeles")).strftime("%a, %b %-d")


async def _join_bodies(request_id: str) -> tuple[list[str], list[str]]:
    [thread] = await db.db.query("SELECT conversation_id FROM messages WHERE subject_id = $1 AND update_kind = 'join_request' LIMIT 1", [request_id])
    rows = await db.db.query(
        "SELECT audience, body FROM messages WHERE conversation_id = $1 AND update_kind = 'join_request' ORDER BY created_at, audience",
        [thread["conversation_id"]],
    )
    others = [r["body"] for r in rows if r["audience"] == "others"]
    coach = [r["body"] for r in rows if r["audience"] == "coach"]
    return coach, others


async def test_accept_posts_only_join_line(database: db.Db) -> None:
    teacher, _parent, request_id, starts_at = await _requested("Alex Join", "Maya Join", "Adult Advanced Group (UTR 6–8)")
    [thread] = await db.db.query("SELECT id AS conversation_id FROM conversations WHERE provider_id = $1 AND kind = 'direct'", [teacher["providerId"]])
    await db.db.query("DELETE FROM messages WHERE conversation_id = $1", [thread["conversation_id"]])
    await _answer(teacher, request_id, "accept")
    day = _day_of(starts_at)
    coach, others = await _join_bodies(request_id)
    assert coach[-1] == f"You accepted Maya’s request to join Adult Advanced Group on {day}."
    assert others[-1] == f"Alex accepted your request to join Adult Advanced Group on {day}."
    assert "(UTR" not in coach[-1]
    [thread] = await db.db.query("SELECT conversation_id FROM messages WHERE subject_id = $1 LIMIT 1", [request_id])
    assert await db.db.query("SELECT id FROM messages WHERE conversation_id = $1 AND update_kind = 'booking_confirmed'", [thread["conversation_id"]]) == []


async def test_decline_sentence_strips_title(database: db.Db) -> None:
    teacher, _parent, request_id, starts_at = await _requested("Alex Decline2", "Maya Decline2", "Adult Advanced Group (UTR 6–8)")
    await _answer(teacher, request_id, "decline")
    day = _day_of(starts_at)
    coach, others = await _join_bodies(request_id)
    assert coach[-1] == f"You declined Maya’s request to join Adult Advanced Group on {day}."
    assert others[-1] == f"Alex declined your request to join Adult Advanced Group on {day}."


async def test_waitlist_sentence(database: db.Db) -> None:
    teacher, _parent, request_id, starts_at = await _requested("Alex Wait", "Maya Wait", "Adult Advanced Group (UTR 6–8)")
    await _answer(teacher, request_id, "waitlist")
    day = _day_of(starts_at)
    coach, others = await _join_bodies(request_id)
    assert coach[-1] == f"You put Maya on the waitlist for Adult Advanced Group on {day}."
    assert others[-1] == f"Alex put you on the waitlist for Adult Advanced Group on {day}."


async def test_child_sentences_name_parent_and_kid(database: db.Db) -> None:
    teacher, _parent, request_id, starts_at = await _requested("Alex Kid", "Dave Kid", "Little Aces (8–10)", "Leo Kid")
    await _answer(teacher, request_id, "accept")
    day = _day_of(starts_at)
    coach, others = await _join_bodies(request_id)
    assert coach[-1] == f"You accepted Dave’s request for Leo to join Little Aces on {day}."
    assert others[-1] == f"Alex accepted your request for Leo to join Little Aces on {day}."
