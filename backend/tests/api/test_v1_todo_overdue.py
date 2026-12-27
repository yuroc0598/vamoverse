from uuid import uuid4

import httpx

from app.core import db
from app.core.db import tx
from app.domains.bookings.service import request_cards as cards_svc
from app.domains.bookings.service.allocation import promote_waitlist
from app.domains.bookings.service.allocation_holds import expire_holds
from app.domains.bookings.service.records import require_session
from tests import world
from tests.api.people import on_the_phone
from tests.bookings.test_invite_facts import _invite_to_session, _self_player_id, _verified_coach


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _session_id(offering_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    return row["id"]


async def _thread(api: httpx.AsyncClient, phone: dict[str, str]) -> dict:
    answer = await api.get("/v1/todo/thread?includeDone=true", headers=phone)
    assert answer.status_code == 200, answer.text[:300]
    return answer.json()


async def _offered(teacher: dict, payer: dict) -> tuple[str, str]:
    await db.db.query("UPDATE providers SET venmo_handle = 'alex-over' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(teacher, capacity=1, priceCents=4000, methods=["venmo"])
    session_id = await _session_id(group["offering"]["id"])
    seat = await world.booked(await world.player("Seat Sam"), session_id, method="venmo")
    made = await world.booked(payer, session_id, method="venmo")
    async with tx() as t:
        await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE id = $1", [seat["booking"]["id"]])
        await promote_waitlist(t, await require_session(t, session_id))
    place = await cards_svc.read_wait_place(db.db, made["booking"]["id"], "family")
    assert place["state"] == "offered"
    return made["booking"]["id"], place["version"]


async def test_run_out_offer_synth_done_then_job(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await world.coach("Alex Over")
    payer = await world.player("Maya Over")
    bid, _ = await _offered(teacher, payer)
    await db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '1 minute' WHERE id = $1", [bid])
    phone = await on_the_phone(payer)
    before = await db.db.query("SELECT status, offer_expires_at FROM bookings WHERE id = $1", [bid])
    full = await _thread(api, phone)
    assert [i for i in full["open"] if i["id"] == f"offer:{bid}"] == []
    [synth] = [i for i in full["done"] if i["id"] == f"offer:{bid}"]
    assert (synth["outcome"], synth["title"]) == ("This offer expired", "A spot opened in Clinic")
    after = await db.db.query("SELECT status, offer_expires_at FROM bookings WHERE id = $1", [bid])
    assert after == before
    assert await db.db.query("SELECT item_id FROM todo_done WHERE item_id = $1", [f"offer:{bid}"]) == []
    assert await expire_holds(db.db) >= 1
    again = await _thread(api, phone)
    assert [i for i in again["done"] if i["id"] == f"offer:{bid}"] != []
    assert len([i for i in again["done"] if i["id"] == f"offer:{bid}"]) == 1
    [real] = [i for i in again["done"] if i["id"] == f"offer:{bid}"]
    assert (real["outcome"], real["title"], real["at"]) == (synth["outcome"], synth["title"], synth["at"])


async def test_stale_pay_refused_with_done(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await world.coach("Alex Stale")
    payer = await world.player("Maya Stale")
    bid, version = await _offered(teacher, payer)
    await db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '1 minute' WHERE id = $1", [bid])
    phone = await on_the_phone(payer)
    late = await api.post(f"/v1/bookings/{bid}/take-offer", headers=_new(phone), json={"version": version, "method": "venmo"})
    assert late.status_code == 409, late.text[:300]
    assert late.json()["error"]["details"]["reason"] == "offer_expired"
    [booking] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [bid])
    assert booking["status"] == "expired"
    assert await db.db.query("SELECT id FROM payments WHERE booking_id = $1 AND status <> 'cancelled'", [bid]) == []
    full = await _thread(api, phone)
    [finished] = [i for i in full["done"] if i["id"] == f"offer:{bid}"]
    assert finished["outcome"] == "This offer expired"
    assert await expire_holds(db.db) >= 0
    again = await _thread(api, phone)
    assert len([i for i in again["done"] if i["id"] == f"offer:{bid}"]) == 1


async def test_begun_class_expires_offer_without_new_one(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await world.coach("Alex Begun")
    payer = await world.player("Maya Begun")
    bid, _ = await _offered(teacher, payer)
    [booking] = await db.db.query("SELECT session_id FROM bookings WHERE id = $1", [bid])
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '1 minute' WHERE id = $1", [booking["session_id"]])
    await db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '2 minutes' WHERE id = $1", [bid])
    phone = await on_the_phone(payer)
    full = await _thread(api, phone)
    assert [i for i in full["open"] if i["id"] == f"offer:{bid}"] == []
    assert [i for i in full["done"] if i["id"] == f"offer:{bid}"] != []
    assert await expire_holds(db.db) >= 0
    others = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND status = 'offered'", [booking["session_id"]])
    assert others == []


async def test_run_out_invite_synth_done_then_job(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach("Alex Invite")
    parent = await world.player("Maya Invite")
    lesson = await world.lesson(teacher, kind="private", capacity=1, title="Private")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [lesson["offering"]["id"]])
    booking_id = await _invite_to_session(api, teacher, parent, session["id"], await _self_player_id(parent["userId"]))
    await db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '1 minute' WHERE id = $1", [booking_id])
    phone = await on_the_phone(parent)
    full = await _thread(api, phone)
    assert [i for i in full["open"] if i["id"] == f"invite:{booking_id}"] == []
    [synth] = [i for i in full["done"] if i["id"] == f"invite:{booking_id}"]
    assert synth["outcome"] == "This invite expired"
    assert await expire_holds(db.db) >= 1
    again = await _thread(api, phone)
    assert len([i for i in again["done"] if i["id"] == f"invite:{booking_id}"]) == 1
