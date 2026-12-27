from typing import Any

import httpx

from app.core import db
from app.domains.chat.service.threads import direct_thread
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed

NOT_OPEN = (400, "lesson_request_mismatch", "That lesson request isn't open for this player any more.")


async def _coach(name: str = "Alex Rivera") -> Any:
    teacher = await world.coach(name)
    await db.db.query(
        "UPDATE providers SET private_minutes = 60, rate_private_cents = 9000, offers_hitting = true, hitting_minutes = 60, rate_hitting_cents = 6000,"
        " safety_status = 'verified', venmo_handle = 'alex-tennis' WHERE id = $1",
        [teacher["providerId"]],
    )
    return teacher


async def _asks(api: httpx.AsyncClient, family: Any, teacher: Any, player_id: str, kind: str = "private") -> str:
    asked = await api.post(
        "/v1/lesson-requests",
        headers=keyed(await on_the_phone(family)),
        json={"coachProviderId": teacher["providerId"], "playerId": player_id, "kind": kind},
    )
    assert asked.status_code == 201, asked.text[:300]
    return asked.json()["requestId"]


async def _picks_a_time(
    api: httpx.AsyncClient, teacher: Any, player_id: str, request_id: str | None, kind: str = "private", start: str = "10:00"
) -> httpx.Response:
    wish = {
        "kind": kind,
        "title": "Hitting" if kind == "hitting" else "Private lesson",
        "capacity": 1,
        "audience": "adults" if kind == "hitting" else "all",
        "priceCents": 6000 if kind == "hitting" else 9000,
        "methods": ["venmo"],
        "startDate": world.in_days(5),
        "startTime": start,
        "durationMinutes": 60,
        "forPlayerId": player_id,
        **({"lessonRequestId": request_id} if request_id else {}),
    }
    return await api.post("/v1/coach/offerings", headers=keyed(await on_the_phone(teacher)), json=wish)


async def _says_yes(api: httpx.AsyncClient, family: Any, player_id: str, cents: int) -> None:
    [seat] = await db.db.query("SELECT id, status, player_id, booked_by_user_id FROM bookings", [])
    assert (seat["status"], seat["player_id"], seat["booked_by_user_id"]) == ("invited", player_id, family["userId"])
    yes = await api.post(f"/v1/bookings/{seat['id']}/accept-invite", headers=keyed(await on_the_phone(family)), json={"method": "venmo"})
    assert yes.status_code == 200, yes.text[:300]
    [seat] = await db.db.query("SELECT status, price_cents FROM bookings", [])
    assert (seat["status"], seat["price_cents"]) == ("confirmed", cents)


async def _nothing_was_made(answer: httpx.Response, expected: tuple[int, str, str]) -> None:
    error = answer.json()["error"]
    assert (answer.status_code, error["details"]["reason"], error["message"]) == expected
    assert await db.db.query("SELECT id FROM offerings", []) == []
    assert await db.db.query("SELECT id FROM bookings", []) == []


async def test_a_coach_answers_a_parent_he_has_never_met_with_a_time(api: httpx.AsyncClient) -> None:
    teacher, dave = await _coach(), await world.player("Dave Kim")
    noah = await world.junior(dave, "Noah Kim", 2015)
    request_id = await _asks(api, dave, teacher, noah["id"])
    made = await _picks_a_time(api, teacher, noah["id"], request_id)
    assert made.status_code == 201, made.text[:300]
    card = (await api.get(f"/v1/lesson-requests/{request_id}", headers=await on_the_phone(dave))).json()
    assert card["state"] == "invited" and card["invite"] is not None
    await _says_yes(api, dave, noah["id"], 9000)
    students = (await api.get("/v1/coach/clients", headers=await on_the_phone(teacher))).json()["items"]
    assert [one["playerName"] for one in students] == ["Noah Kim"]


async def test_a_coach_answers_a_player_he_has_never_met_after_the_waitlist(api: httpx.AsyncClient) -> None:
    teacher, maya = await _coach(), await world.player("Maya Chen")
    request_id = await _asks(api, maya, teacher, maya["playerId"])
    coach = await on_the_phone(teacher)
    card = (await api.get(f"/v1/coach/lesson-requests/{request_id}", headers=coach)).json()
    kept = await api.post(f"/v1/coach/lesson-requests/{request_id}/add-to-waitlist", headers=keyed(coach), json={"version": card["version"]})
    assert kept.status_code == 200, kept.text[:300]
    made = await _picks_a_time(api, teacher, maya["playerId"], request_id)
    assert made.status_code == 201, made.text[:300]
    await _says_yes(api, maya, maya["playerId"], 9000)
    twice = await _picks_a_time(api, teacher, maya["playerId"], request_id, start="14:00")
    assert (twice.status_code, twice.json()["error"]["message"]) == (400, NOT_OPEN[2])


async def test_a_request_to_hit_together_is_answered_the_same_way(api: httpx.AsyncClient) -> None:
    teacher, maya = await _coach(), await world.player("Maya Chen")
    request_id = await _asks(api, maya, teacher, maya["playerId"], "hitting")
    made = await _picks_a_time(api, teacher, maya["playerId"], request_id, "hitting")
    assert made.status_code == 201, made.text[:300]
    await _says_yes(api, maya, maya["playerId"], 6000)


async def test_the_family_takes_it_back_while_he_fills_in_the_form(api: httpx.AsyncClient) -> None:
    teacher, maya = await _coach(), await world.player("Maya Chen")
    request_id = await _asks(api, maya, teacher, maya["playerId"])
    family = await on_the_phone(maya)
    version = (await api.get(f"/v1/lesson-requests/{request_id}", headers=family)).json()["version"]
    back = await api.post(f"/v1/lesson-requests/{request_id}/take-back", headers=keyed(family), json={"version": version})
    assert back.status_code == 200, back.text[:300]
    await _nothing_was_made(await _picks_a_time(api, teacher, maya["playerId"], request_id), NOT_OPEN)


async def test_he_declined_it_himself_before(api: httpx.AsyncClient) -> None:
    teacher, maya = await _coach(), await world.player("Maya Chen")
    request_id = await _asks(api, maya, teacher, maya["playerId"])
    coach = await on_the_phone(teacher)
    version = (await api.get(f"/v1/coach/lesson-requests/{request_id}", headers=coach)).json()["version"]
    declined = await api.post(f"/v1/coach/lesson-requests/{request_id}/decline", headers=keyed(coach), json={"version": version})
    assert declined.status_code == 200, declined.text[:300]
    await _nothing_was_made(await _picks_a_time(api, teacher, maya["playerId"], request_id), NOT_OPEN)
    without = (403, "not_connected", "Connect with Maya Chen first.")
    await _nothing_was_made(await _picks_a_time(api, teacher, maya["playerId"], None), without)


async def test_a_request_opens_the_door_only_for_its_own_child_and_coach(api: httpx.AsyncClient) -> None:
    teacher, other = await _coach(), await world.coach("Sam Lee")
    dave = await world.player("Dave Kim")
    noah, leo = await world.junior(dave, "Noah Kim", 2015), await world.junior(dave, "Leo Kim", 2016)
    for_noah = await _asks(api, dave, teacher, noah["id"])
    await _nothing_was_made(await _picks_a_time(api, teacher, leo["id"], for_noah), NOT_OPEN)
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [other["providerId"]])
    await _nothing_was_made(await _picks_a_time(api, other, noah["id"], for_noah), NOT_OPEN)
    await _nothing_was_made(await _picks_a_time(api, teacher, noah["id"], "lrq_nothing"), NOT_OPEN)


async def test_a_family_that_blocks_him_after_asking_gets_no_time(api: httpx.AsyncClient) -> None:
    teacher, maya = await _coach(), await world.player("Maya Chen")
    request_id = await _asks(api, maya, teacher, maya["playerId"])
    thread = await direct_thread(db.db, teacher["providerId"], maya["userId"])
    assert (await api.put(f"/v1/threads/{thread}/block", headers=await on_the_phone(maya))).status_code == 204
    await _nothing_was_made(await _picks_a_time(api, teacher, maya["playerId"], request_id), NOT_OPEN)


async def test_an_open_request_never_gets_past_a_block(api: httpx.AsyncClient) -> None:
    teacher, maya = await _coach(), await world.player("Maya Chen")
    request_id = await _asks(api, maya, teacher, maya["playerId"])
    await db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], maya["userId"]])
    refused = await _picks_a_time(api, teacher, maya["playerId"], request_id)
    assert refused.status_code == 403, refused.text[:300]
    assert refused.json()["error"]["details"]["reason"] != "not_connected"
    assert await db.db.query("SELECT id FROM offerings", []) == []
    assert await db.db.query("SELECT id FROM bookings", []) == []
