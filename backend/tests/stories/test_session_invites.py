import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people
from tests.stories.conftest import fresh_phone


async def _clinic(api: httpx.AsyncClient) -> dict:
    teacher, parent = await people.connected_coach_and_player()
    await people.make_client(api, teacher, parent, startDate=world.in_days(6))
    lesson = await world.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["cash"], audience="adults")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [lesson["offering"]["id"]])
    me = {"id": await people.player_id(parent["userId"])}
    return {"teacher": teacher, "parent": parent, "session": session, "player_id": me["id"]}


async def _invite(api: httpx.AsyncClient, found: dict) -> httpx.Response:
    return await api.post(
        f"/v1/coach/sessions/{found['session']['id']}/invites",
        headers=await on_the_phone(found["teacher"]),
        json={"playerId": found["player_id"]},
    )


async def test_invite_repeats_idempotently_then_refuses_the_booked(api: httpx.AsyncClient) -> None:
    found = await _clinic(api)
    first = await _invite(api, found)
    assert first.status_code == 201, first.text[:300]
    second = await _invite(api, found)
    assert second.status_code == 201, second.text[:300]
    assert second.json()["bookingId"] == first.json()["bookingId"]
    accepted = await api.post(
        f"/v1/bookings/{first.json()['bookingId']}/accept-invite",
        headers=await on_the_phone(found["parent"]),
        json={"allInSeries": False, "method": "cash"},
    )
    assert accepted.status_code == 200, accepted.text[:300]
    again = await _invite(api, found)
    assert refusal(again) == (409, "conflict", "already_booked"), again.text[:300]


async def test_invite_refuses_foreign_sessions_and_strangers(api: httpx.AsyncClient) -> None:
    found = await _clinic(api)
    other = await world.coach("Sam Coach")
    foreign = await api.post(
        f"/v1/coach/sessions/{found['session']['id']}/invites",
        headers=await on_the_phone(other),
        json={"playerId": found["player_id"]},
    )
    assert refusal(foreign)[0:2] == (404, "not_found"), foreign.text[:300]
    stranger = await world.player("Stranger Danger")
    sid = {"id": await people.player_id(stranger["userId"])}
    unknown = await api.post(
        f"/v1/coach/sessions/{found['session']['id']}/invites",
        headers=await on_the_phone(found["teacher"]),
        json={"playerId": sid["id"]},
    )
    assert refusal(unknown)[0:2] == (404, "not_found"), unknown.text[:300]


async def test_phone_invite_allows_a_series_session_and_refuses_bad_numbers(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    series = await world.lesson(
        teacher, kind="group", capacity=4, priceCents=4000, methods=["cash"], audience="adults", repeatWeekdays=[2], endDate=world.in_days(20)
    )
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [series["offering"]["id"]])
    coach = await on_the_phone(teacher)
    serial = await api.post(f"/v1/coach/sessions/{session['id']}/phone-invites", headers=coach, json={"phone": "+14155550105", "name": "Sam"})
    assert serial.status_code == 201, serial.text[:300]
    assert serial.json()["inviteId"].startswith("inv_")
    assert serial.json()["seriesScoped"] is False
    found = await _clinic(api)
    bad = await api.post(
        f"/v1/coach/sessions/{found['session']['id']}/phone-invites",
        headers=await on_the_phone(found["teacher"]),
        json={"phone": "1234567", "name": "Sam"},
    )
    assert refusal(bad) == (400, "bad_request", "invalid_phone"), bad.text[:300]


async def test_phone_invite_falls_back_to_the_number(api: httpx.AsyncClient) -> None:
    found = await _clinic(api)
    number = fresh_phone()
    done = await api.post(
        f"/v1/coach/sessions/{found['session']['id']}/phone-invites",
        headers=await on_the_phone(found["teacher"]),
        json={"phone": number},
    )
    assert done.status_code == 201, done.text[:300]
    assert done.json()["seriesScoped"] is False
    assert done.json()["inviteId"].startswith("inv_")
    [row] = await _db.db.query("SELECT name FROM client_invites WHERE id = $1", [done.json()["inviteId"]])
    assert row["name"] == number


async def test_second_number_to_one_session_is_a_neutral_conflict(api: httpx.AsyncClient) -> None:
    found = await _clinic(api)
    coach = await on_the_phone(found["teacher"])
    first = await api.post(f"/v1/coach/sessions/{found['session']['id']}/phone-invites", headers=coach, json={"phone": fresh_phone(), "name": "Sam"})
    assert first.status_code == 201, first.text[:300]
    assert first.json()["inviteId"].startswith("inv_")
    second = await api.post(f"/v1/coach/sessions/{found['session']['id']}/phone-invites", headers=coach, json={"phone": fresh_phone(), "name": "Pat"})
    assert refusal(second) == (409, "conflict", "phone_already_invited"), second.text[:300]
    [count] = await _db.db.query("SELECT count(*) AS n FROM session_phone_invites")
    assert count["n"] == 1


async def test_same_number_reinvites_idempotently(api: httpx.AsyncClient) -> None:
    found = await _clinic(api)
    number = fresh_phone()
    first = await api.post(
        f"/v1/coach/sessions/{found['session']['id']}/phone-invites",
        headers=await on_the_phone(found["teacher"]),
        json={"phone": number, "name": "Sam"},
    )
    assert first.status_code == 201, first.text[:300]
    again = await api.post(
        f"/v1/coach/sessions/{found['session']['id']}/phone-invites",
        headers=await on_the_phone(found["teacher"]),
        json={"phone": number, "name": "Sam"},
    )
    assert again.status_code == 201, again.text[:300]
    assert again.json()["inviteId"] == first.json()["inviteId"]
    [count] = await _db.db.query("SELECT count(*) AS n FROM session_phone_invites")
    assert count["n"] == 1
