import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.bookings.test_invite_facts import _camp_invite, _invite_to_session, _self_player_id, _verified_coach


async def test_camp_invite_title_form(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach("Alex Title")
    parent = await world.player("Dave Title")
    kid = await world.junior(parent, "Leo Title", 2016)
    reg_id, _ = await _camp_invite(api, teacher, parent, kid["id"], price_cents=25500)
    items = (await api.get("/v1/todo/thread", headers=await on_the_phone(parent))).json()["open"]
    [mine] = [i for i in items if i["id"] == f"event_invite:{reg_id}"]
    assert mine["title"] == "Junior Camp for Leo"
    assert mine["context"] == "Alex invited Leo \u00b7 9 AM\u201312 PM \u00b7 Central Park Courts"
    assert mine["amount"] == {"text": "$255", "cents": 25500}
    assert mine["detail"].startswith("Alex Title invited you to Junior Camp for Leo.")


async def test_booking_invite_title_form(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach("Alex Book")
    parent = await world.player("Maya Book")
    lesson = await world.lesson(teacher, kind="private", capacity=1, title="Private")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [lesson["offering"]["id"]])
    booking_id = await _invite_to_session(api, teacher, parent, session["id"], await _self_player_id(parent["userId"]))
    items = (await api.get("/v1/todo/thread", headers=await on_the_phone(parent))).json()["open"]
    [mine] = [i for i in items if i["id"] == f"invite:{booking_id}"]
    assert mine["title"] == "Private"
    assert mine["context"].startswith("Alex invited you \u00b7 ")
    assert mine["days"] != []
