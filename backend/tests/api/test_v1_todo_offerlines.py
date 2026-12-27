from uuid import uuid4

import httpx

from app.core import db
from app.domains.bookings.service import request_cards as cards_svc
from app.domains.bookings.service import request_offers as offers_svc
from app.domains.chat.service.threads import direct_thread
from tests import world
from tests.api.people import on_the_phone
from tests.api.test_v1_todo_moves import _thread, _verified_coach


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _offered(api: httpx.AsyncClient, teacher, parent, kid, price_cents: int = 0) -> tuple[str, str, str, dict[str, str]]:
    phone = await on_the_phone(parent)
    lesson = await world.lesson(teacher, kind="group", capacity=6, audience="all", priceCents=price_cents)
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": row["id"], "playerIds": [kid["id"]]})
    assert made.status_code == 201, made.text[:300]
    bid = made.json()["booking"]["id"]
    await db.db.query("UPDATE bookings SET status = 'offered', payment_status = 'due', offer_expires_at = now() + interval '1 day' WHERE id = $1", [bid])
    place = await api.get(f"/v1/bookings/{bid}/wait-place", headers=phone)
    assert place.status_code == 200, place.text[:300]
    return bid, row["id"], place.json()["version"], phone


async def _done(api: httpx.AsyncClient, phone: dict[str, str], item_id: str) -> dict:
    thread = await _thread(api, phone, done=True)
    found = [i for i in thread["done"] if i["id"] == item_id]
    assert len(found) == 1, [i["id"] for i in thread["done"]]
    return found[0]


async def _no_offer_line(api: httpx.AsyncClient, phone: dict[str, str], item_id: str) -> None:
    thread = await _thread(api, phone, done=True)
    assert [i for i in thread["done"] if i["id"] == item_id] == []


async def test_take_offer_writes_took(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya Take")
    kid = await world.junior(parent, "Noah Take", 2016)
    bid, _, version, phone = await _offered(api, teacher, parent, kid)
    took = await api.post(f"/v1/bookings/{bid}/take-offer", headers=_new(phone), json={"version": version, "method": "cash"})
    assert took.status_code == 200, took.text[:300]
    mine = await _done(api, phone, f"offer:{bid}")
    assert mine["outcome"] == "Took the spot"
    await _no_offer_line(api, await on_the_phone(teacher), f"offer:{bid}")


async def test_decline_offer_writes_left(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya NoThanks")
    kid = await world.junior(parent, "Noah NoThanks", 2016)
    bid, _, version, phone = await _offered(api, teacher, parent, kid)
    left = await api.post(f"/v1/bookings/{bid}/decline-offer", headers=_new(phone), json={"version": version})
    assert left.status_code == 200, left.text[:300]
    mine = await _done(api, phone, f"offer:{bid}")
    assert mine["outcome"] == "Left the waitlist"
    await _no_offer_line(api, await on_the_phone(teacher), f"offer:{bid}")


async def test_remove_offer_writes_took_off(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya Removed")
    kid = await world.junior(parent, "Noah Removed", 2016)
    bid, _, _, phone = await _offered(api, teacher, parent, kid)
    place = await cards_svc.read_wait_place(db.db, bid, "coach")
    await offers_svc.remove_from_waitlist_checked(db.db, bid, place["version"])
    mine = await _done(api, phone, f"offer:{bid}")
    assert mine["outcome"] == "Alex took you off the waitlist"
    await _no_offer_line(api, await on_the_phone(teacher), f"offer:{bid}")


async def test_block_offer_writes_unavailable(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya Blocked")
    kid = await world.junior(parent, "Noah Blocked", 2016)
    bid, _, _, phone = await _offered(api, teacher, parent, kid)
    thread_id = await direct_thread(db.db, teacher["providerId"], parent["userId"])
    blocked = await api.put(f"/v1/threads/{thread_id}/block", headers=_new(phone))
    assert blocked.status_code == 204, blocked.text[:300]
    mine = await _done(api, phone, f"offer:{bid}")
    assert mine["outcome"] == "This offer is no longer available"


async def test_cancel_session_writes_cancelled(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Maya Cancelled")
    kid = await world.junior(parent, "Noah Cancelled", 2016)
    bid, session_id, _, phone = await _offered(api, teacher, parent, kid)
    coach = await on_the_phone(teacher)
    gone = await api.post(f"/v1/coach/sessions/{session_id}/cancel", headers=_new(coach), json={"reason": "rain"})
    assert gone.status_code == 200, gone.text[:400]
    mine = await _done(api, phone, f"offer:{bid}")
    assert mine["outcome"] == "This class was cancelled"
    await _no_offer_line(api, coach, f"offer:{bid}")
