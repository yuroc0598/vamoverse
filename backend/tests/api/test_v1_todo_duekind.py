from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.api.test_v1_todo_moves import _ask_change, _verified_coach
from tests.bookings.test_invite_facts import _invite_to_session, _self_player_id
from tests.bookings.test_invite_facts import _verified_coach as _invite_coach


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _session_id(offering_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    return row["id"]


async def _open(api: httpx.AsyncClient, phone: dict[str, str], item_id: str) -> dict:
    items = (await api.get("/v1/todo/thread", headers=phone)).json()["open"]
    return next(i for i in items if i["id"] == item_id)


async def test_invite_due_kind_answer(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _invite_coach("Alex Due")
    parent = await world.player("Maya Due")
    lesson = await world.lesson(teacher, kind="private", capacity=1, title="Private")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [lesson["offering"]["id"]])
    booking_id = await _invite_to_session(api, teacher, parent, session["id"], await _self_player_id(parent["userId"]))
    mine = await _open(api, await on_the_phone(parent), f"invite:{booking_id}")
    assert (mine["dueKind"], mine["dueAt"] is not None) == ("answer", True)


async def test_pay_due_kind_pay(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    await db.db.query("UPDATE providers SET venmo_handle = 'alex-due' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Maya Pay")
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["venmo"])
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": await _session_id(lesson["offering"]["id"]), "method": "venmo"})
    mine = await _open(api, phone, f"pay:{made.json()['booking']['id']}")
    assert (mine["dueKind"], mine["held"]) == ("pay", False)


async def test_held_pay_due_kind_spot_held(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    await db.db.query("UPDATE providers SET venmo_handle = 'alex-held' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Maya Held")
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["venmo"])
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": await _session_id(lesson["offering"]["id"]), "method": "venmo"})
    bid = made.json()["booking"]["id"]
    await db.db.query("UPDATE bookings SET status = 'held', payment_status = 'due', hold_expires_at = now() + interval '1 day' WHERE id = $1", [bid])
    await db.db.query(
        "INSERT INTO payments (id, provider_id, payer_user_id, purpose, booking_id, amount_cents, mode, status, processor, idempotency_key)"
        " VALUES ($1, $2, $3, 'booking', $4, 9000, 'checkout', 'pending', 'dev', $1)",
        [f"pmt_held_{bid[-8:]}", teacher["providerId"], parent["userId"], bid],
    )
    mine = await _open(api, phone, f"pay:{bid}")
    assert (mine["dueKind"], mine["held"]) == ("spot_held", True)


async def test_offer_due_kind_held(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    await db.db.query("UPDATE providers SET venmo_handle = 'alex-offer' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Maya Offer")
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["venmo"], startDate=world.in_days(5))
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": await _session_id(lesson["offering"]["id"]), "method": "venmo"})
    bid = made.json()["booking"]["id"]
    await db.db.query("UPDATE bookings SET status = 'offered', payment_status = 'due', offer_expires_at = now() + interval '1 day' WHERE id = $1", [bid])
    mine = await _open(api, phone, f"offer:{bid}")
    assert mine["dueKind"] == "held"


async def test_move_due_kind_answer_and_join_none(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya Move")
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="private", capacity=1)
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": await _session_id(lesson["offering"]["id"])})
    assert made.status_code == 201, made.text[:300]
    change_id = await _ask_change(api, teacher, await _session_id(lesson["offering"]["id"]))
    mine = await _open(api, phone, f"move_request:{change_id}")
    assert mine["dueKind"] == "answer"
    await db.db.query("UPDATE players SET tier = 'beginner' WHERE user_id = $1", [parent["userId"]])
    group = await world.lesson(teacher, kind="group", capacity=6, audience="all", priceCents=4500, methods=["cash"], levelTiers=["intermediate"])
    asked = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": await _session_id(group["offering"]["id"]), "method": "cash"})
    assert asked.json()["booking"]["status"] == "requested", asked.text[:300]
    other = await _open(api, await on_the_phone(teacher), f"request:{asked.json()['booking']['id']}")
    assert "dueKind" not in other
