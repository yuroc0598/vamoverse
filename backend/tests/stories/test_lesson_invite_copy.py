from datetime import date, timedelta

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people


async def _join(api: httpx.AsyncClient, person: dict, teacher: dict, player: str | None = None) -> None:
    [row] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    body = {"code": row["code"]}
    if player:
        body["playerId"] = player
    joined = await api.post("/v1/me/coaches", headers=await on_the_phone(person), json=body)
    assert joined.status_code in (200, 201), joined.text[:300]


async def _thread(api: httpx.AsyncClient, person: dict, teacher: dict) -> str:
    opened = await api.post("/v1/threads", headers=await on_the_phone(person), json={"userId": teacher["userId"]})
    assert opened.status_code == 201, opened.text[:300]
    return opened.json()["threadId"]


async def _system_bodies(api: httpx.AsyncClient, person: dict, thread: str) -> list[str]:
    read = await api.get(f"/v1/threads/{thread}/messages", headers=await on_the_phone(person))
    assert read.status_code == 200, read.text[:300]
    return [m["body"] for m in read.json()["messages"] if m.get("kind") == "system"]


async def _invite(api: httpx.AsyncClient, coach: dict, session: str, player: str) -> str:
    invited = await api.post(f"/v1/coach/sessions/{session}/invites", headers=coach, json={"playerId": player})
    assert invited.status_code == 201, invited.text[:300]
    return invited.json()["bookingId"]


async def test_private_invite_names_day_and_time_on_both_sides(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    maya = await world.player("Emma Stone")
    await _join(api, maya, teacher)
    thread = await _thread(api, maya, teacher)
    thursday = world.next_weekday(4)
    made = await world.lesson(
        teacher,
        kind="private",
        title="Private lesson",
        capacity=1,
        priceCents=9000,
        methods=["cash"],
        startDate=thursday,
        startTime="19:00",
        durationMinutes=60,
    )
    await _invite(api, coach, await people.session_id(made["offering"]["id"]), await people.player_id(maya["userId"]))
    assert "Alex invited you to a private lesson Thu at 7 PM." in await _system_bodies(api, maya, thread)
    assert "You invited Emma to a private lesson Thu at 7 PM." in await _system_bodies(api, teacher, thread)


async def test_group_invite_names_kid_and_title_on_both_sides(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    dave = await world.player("Dave Kim")
    [noah] = [k["id"] for k in await people.kids(dave, ("Noah Kim",), "green_ball")]
    await _join(api, dave, teacher, noah)
    thread = await _thread(api, dave, teacher)
    made = await world.lesson(teacher, kind="group", title="Cardio Tennis", capacity=6, audience="all")
    await _invite(api, coach, await people.session_id(made["offering"]["id"]), noah)
    assert "Alex invited Noah to Cardio Tennis." in await _system_bodies(api, dave, thread)
    assert "You invited Noah to Cardio Tennis." in await _system_bodies(api, teacher, thread)


async def test_private_and_hitting_invites_name_kid_with_day_time(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified', offers_hitting = true WHERE id = $1", [teacher["providerId"]])
    dave = await world.player("Dave Kim")
    [noah] = [k["id"] for k in await people.kids(dave, ("Noah Kim",), "green_ball")]
    await _join(api, dave, teacher, noah)
    thread = await _thread(api, dave, teacher)
    priv = await world.lesson(
        teacher,
        kind="private",
        title="Private lesson",
        capacity=1,
        priceCents=9000,
        methods=["cash"],
        startDate=world.next_weekday(4),
        startTime="19:00",
        durationMinutes=60,
    )
    await _invite(api, coach, await people.session_id(priv["offering"]["id"]), noah)
    assert "Alex invited Noah to a private lesson Thu at 7 PM." in await _system_bodies(api, dave, thread)
    assert "You invited Noah to a private lesson Thu at 7 PM." in await _system_bodies(api, teacher, thread)
    hit = await world.lesson(
        teacher,
        kind="hitting",
        title="Paid hitting",
        capacity=1,
        priceCents=9000,
        methods=["cash"],
        startDate=(date.fromisoformat(world.next_weekday(4)) + timedelta(days=7)).isoformat(),
        startTime="19:00",
        durationMinutes=60,
    )
    await _invite(api, coach, await people.session_id(hit["offering"]["id"]), noah)
    assert "Alex invited Noah to paid hitting Thu at 7 PM." in await _system_bodies(api, dave, thread)
    assert "You invited Noah to paid hitting Thu at 7 PM." in await _system_bodies(api, teacher, thread)
