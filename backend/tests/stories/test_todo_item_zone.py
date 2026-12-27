from uuid import uuid4

import httpx

from app.core import db
from app.domains.bookings.schemas import NewBooking
from app.domains.bookings.service import booking as booking_svc
from tests import world
from tests.api.people import on_the_phone


async def _book(teacher: dict, parent: dict, session_id: str, method: str) -> str:
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    done = await booking_svc.book(db.db, parent, NewBooking.model_validate({"sessionId": session_id, "playerIds": [me["id"]], "method": method}), uuid4().hex)
    return done["booking"]["id"]


async def _lesson(teacher: dict) -> str:
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = 'acct_tz', venmo_handle = 'alex-tennis' WHERE id = $1",
        [teacher["providerId"]],
    )
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=4000, methods=["card", "cash"], audience="adults")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    return session["id"]


async def _todo(api: httpx.AsyncClient, headers: dict[str, str]) -> list[dict]:
    page = await api.get("/v1/todo/thread", headers=headers)
    assert page.status_code == 200, page.text[:300]
    return page.json()["open"]


async def test_card_bill_carries_lesson_zone(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    parent = await world.player("Bill Fam")
    booking_id = await _book(teacher, parent, await _lesson(teacher), "card")
    mine = await on_the_phone(parent)
    [item] = [i for i in await _todo(api, mine) if i["id"] == f"pay:{booking_id}"]
    assert item["dueAt"] is not None
    assert item["timeZone"] == "America/Los_Angeles"


async def test_camp_bill_carries_camp_zone(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    parent = await world.player("Camp Bill Fam")
    made = await world.camp(teacher, methods=["cash"], options=[{"label": "Whole camp", "priceCents": 9000}])
    reg = await world.registered(parent, made)
    mine = await on_the_phone(parent)
    [item] = [i for i in await _todo(api, mine) if i["id"] == f"pay:{reg['registration']['id']}"]
    assert item["timeZone"] == "America/Los_Angeles"


async def test_held_spot_carries_lesson_zone(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await db.db.query("UPDATE providers SET charges_enabled = true, stripe_account_id = 'acct_hold' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Held Fam")
    booking_id = await _book(teacher, parent, await _lesson(teacher), "card")
    [b] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [booking_id])
    assert b["status"] == "held", b
    mine = await on_the_phone(parent)
    [item] = [i for i in await _todo(api, mine) if i["id"] == f"pay:{booking_id}"]
    assert item["held"] is True
    assert item["timeZone"] == "America/Los_Angeles"


async def test_offered_spot_carries_lesson_zone(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    parent = await world.player("Offer Fam")
    booking_id = await _book(teacher, parent, await _lesson(teacher), "cash")
    await db.db.query("UPDATE bookings SET status = 'offered', offer_expires_at = now() + interval '2 days' WHERE id = $1", [booking_id])
    mine = await on_the_phone(parent)
    [item] = [i for i in await _todo(api, mine) if i["id"] == f"offer:{booking_id}"]
    assert item["timeZone"] == "America/Los_Angeles"
