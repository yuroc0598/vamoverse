import httpx

from app.core import db
from app.domains.bookings.service.allocation_holds import expire_holds
from tests import world
from tests.api.people import on_the_phone
from tests.bookings.test_invite_facts import _invite_to_session, _self_player_id, _verified_coach


async def test_invite_open_until_start_expires_with_done_both_sides(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach("Alex Cutoff")
    parent = await world.player("Maya Cutoff")
    lesson = await world.lesson(teacher, kind="private", capacity=1, title="Private")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [lesson["offering"]["id"]])
    booking_id = await _invite_to_session(api, teacher, parent, session["id"], await _self_player_id(parent["userId"]))
    await db.db.query(
        "UPDATE bookings SET offer_expires_at = now() - interval '1 minute' WHERE id = $1",
        [booking_id],
    )
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '1 minute' WHERE id = $1", [session["id"]])
    assert await expire_holds(db.db) >= 1
    family = (await api.get("/v1/todo/thread?includeDone=true", headers=await on_the_phone(parent))).json()
    [mine] = [i for i in family["done"] if i["id"] == f"invite:{booking_id}"]
    assert mine["outcome"] == "This invite expired"
    side = (await api.get("/v1/todo/thread?includeDone=true", headers=await on_the_phone(teacher))).json()
    [theirs] = [i for i in side["done"] if i["id"] == f"invite:{booking_id}"]
    assert theirs["outcome"] == "This invite expired"
