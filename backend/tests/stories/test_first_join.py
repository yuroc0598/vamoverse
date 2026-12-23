import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone


async def _confirmed_group_booking() -> tuple[dict, dict, str]:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(teacher, kind="group", capacity=4, priceCents=5000, methods=["cash"], audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    person = await world.player()
    booking = await world.booked(person, session["id"], method="cash")
    return teacher, person, booking["booking"]["id"]


async def test_first_confirmed_booking_records_the_join(api: httpx.AsyncClient) -> None:
    _, person, _ = await _confirmed_group_booking()
    assert (await api.get("/v1/threads", headers=await on_the_phone(person))).status_code == 200
    joins = await _db.db.query("SELECT kind, show_name AS show FROM chat_first_join WHERE user_id = $1", [person["userId"]])
    assert joins, "a confirmed group booking records the first join"
    assert [(j["kind"], j["show"]) for j in joins] == [("offering", False)]


async def test_repeat_booking_keeps_the_first_decision(api: httpx.AsyncClient) -> None:
    teacher, person, first_bid = await _confirmed_group_booking()
    group = await world.lesson(teacher, kind="group", capacity=4, priceCents=5000, methods=["cash"], audience="all", startTime="19:00")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    second = await world.booked(person, session["id"], method="cash")
    assert second["booking"]["id"] != first_bid
    assert (await api.get("/v1/threads", headers=await on_the_phone(person))).status_code == 200
    joins = await _db.db.query("SELECT kind, source_id AS source FROM chat_first_join WHERE user_id = $1", [person["userId"]])
    assert len(joins) == 2
    assert len({j["source"] for j in joins}) == 2


async def test_shown_name_choice_is_recorded(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(teacher, kind="group", capacity=4, priceCents=5000, methods=["cash"], audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    person = await world.player("Ava Show")
    mine = await on_the_phone(person)
    assert (await api.patch("/v1/me/account", headers=mine, json={"showNameInNewGroups": True})).status_code == 200
    booking = await world.booked(person, session["id"], method="cash")
    assert booking["booking"]["id"]
    assert (await api.get("/v1/threads", headers=mine)).status_code == 200
    joins = await _db.db.query("SELECT show_name AS show FROM chat_first_join WHERE user_id = $1", [person["userId"]])
    assert [j["show"] for j in joins] == [True]
