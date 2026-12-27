from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.bookings.test_invite_facts import _camp_invite, _invite_to_session, _self_player_id, _verified_coach


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _open(api: httpx.AsyncClient, phone: dict[str, str], item_id: str) -> dict:
    items = (await api.get("/v1/todo/thread", headers=phone)).json()["open"]
    return next(i for i in items if i["id"] == item_id)


async def test_camp_invite_splits_title(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach("Alex Split")
    parent = await world.player("Dave Split")
    kid = await world.junior(parent, "Leo Split", 2016)
    reg_id, _ = await _camp_invite(api, teacher, parent, kid["id"], price_cents=25500)
    mine = await _open(api, await on_the_phone(parent), f"event_invite:{reg_id}")
    assert mine["title"] == "Junior Camp for Leo"
    assert mine["titleMain"] == "Junior Camp"
    assert mine["titleFor"] == "for Leo"


async def test_self_invite_has_no_for_part(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach("Alex Self")
    parent = await world.player("Maya Self")
    lesson = await world.lesson(teacher, kind="private", capacity=1, title="Private")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [lesson["offering"]["id"]])
    booking_id = await _invite_to_session(api, teacher, parent, session["id"], await _self_player_id(parent["userId"]))
    mine = await _open(api, await on_the_phone(parent), f"invite:{booking_id}")
    assert mine["title"] == "Private"
    assert mine["titleMain"] == "Private"
    assert "titleFor" not in mine


async def test_brackets_stripped_from_main(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach("Alex Bracket")
    parent = await world.player("Dave Bracket")
    kid = await world.junior(parent, "Noah Bracket", 2016)
    lesson = await world.lesson(teacher, kind="group", capacity=6, title="Junior Development (10–14)")
    await db.db.query("UPDATE offerings SET title = 'Junior Development (10–14)' WHERE id = $1", [lesson["offering"]["id"]])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [lesson["offering"]["id"]])
    [kp] = await db.db.query("SELECT id FROM players WHERE id = $1", [kid["id"]])
    booking_id = await _invite_to_session(api, teacher, parent, session["id"], kp["id"])
    mine = await _open(api, await on_the_phone(parent), f"invite:{booking_id}")
    assert mine["titleMain"] == "Junior Development"
    assert mine["title"] == "Junior Development for Noah"
    assert mine["titleFor"] == "for Noah"
    assert mine["people"] == [{"playerId": kp["id"], "name": "Noah Bracket"}]


async def test_offer_splits_title(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach("Alex Offer")
    await db.db.query("UPDATE providers SET venmo_handle = 'alex-offer' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Maya Offer")
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["venmo"], startDate=world.in_days(5))
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": row["id"], "method": "venmo"})
    bid = made.json()["booking"]["id"]
    await db.db.query("UPDATE bookings SET status = 'offered', payment_status = 'due', offer_expires_at = now() + interval '1 day' WHERE id = $1", [bid])
    mine = await _open(api, phone, f"offer:{bid}")
    assert mine["titleMain"] == "Clinic"
    assert "titleFor" not in mine


async def test_bill_for_child_splits_title(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach("Alex Bill")
    await db.db.query("UPDATE providers SET venmo_handle = 'alex-bill' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Bill")
    kid = await world.junior(parent, "Leo Bill", 2016)
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="group", capacity=6, audience="all", title="Little Aces", priceCents=9000, methods=["venmo"])
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": row["id"], "playerIds": [kid["id"]], "method": "venmo"})
    assert made.status_code == 201, made.text[:300]
    mine = await _open(api, phone, f"pay:{made.json()['booking']['id']}")
    assert mine["titleMain"] == "Little Aces"
    assert mine["titleFor"] == "for Leo"


async def test_join_request_carries_chip_fields(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach("Alex Join")
    parent = await world.player("Ken Join")
    phone = await on_the_phone(parent)
    await db.db.query("UPDATE players SET tier = 'beginner' WHERE user_id = $1", [parent["userId"]])
    lesson = await world.lesson(teacher, kind="group", capacity=6, audience="all", priceCents=4500, methods=["cash"], levelTiers=["intermediate"])
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": row["id"], "method": "cash"})
    assert made.json()["booking"]["status"] == "requested", made.text[:300]
    mine = await _open(api, await on_the_phone(teacher), f"request:{made.json()['booking']['id']}")
    assert mine["level"] == mine["join"]["player"]["level"]
    assert mine["levelNeeds"] == mine["join"]["levelNeeds"]
    assert mine["spotsLeft"] == mine["join"]["klass"]["spotsLeft"]
    assert mine["waitingCount"] == mine["join"]["waitingCount"]
