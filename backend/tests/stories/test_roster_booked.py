from datetime import datetime

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import keyed


async def _coach() -> tuple:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-tennis' WHERE id = $1", [teacher["providerId"]])
    return teacher, await on_the_phone(teacher)


async def _junior_family(name: str = "Dave Kim", kid: str = "Noah Kim"):
    parent = await world.player(name)
    junior = await world.junior(parent, kid, int(world.today()[:4]) - 10)
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    return parent, junior


async def _book(api: httpx.AsyncClient, parent, session_id: str, player_id: str) -> dict:
    made = await api.post(
        "/v1/bookings", headers=keyed(await on_the_phone(parent)), json={"sessionId": session_id, "playerIds": [player_id], "method": "venmo"}
    )
    assert made.status_code == 201, made.text[:300]
    return made.json()["booking"]


async def _private(teacher, startDate: str | None = None, **changes) -> str:
    lesson = await world.lesson(
        teacher,
        kind="private",
        capacity=1,
        priceCents=9000,
        methods=["venmo"],
        audience="all",
        startDate=startDate or world.in_days(4),
        **changes,
    )
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [lesson["offering"]["id"]])
    return session["id"]


async def _row(api: httpx.AsyncClient, coach, player_id: str, booked: bool):
    params = {"includeArchived": "true"}
    if booked:
        params["booked"] = "true"
    listed = await api.get("/v1/coach/clients", headers=coach, params=params)
    assert listed.status_code == 200, listed.text[:300]
    return next((c for c in listed.json()["items"] if c["playerId"] == player_id), None)


async def test_last_ended_is_the_most_recent_ended_lesson(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach()
    parent, junior = await _junior_family()
    future = await _private(teacher, startDate=world.in_days(3), startTime="08:00")
    past = await _private(teacher, startDate=world.in_days(6))
    await _book(api, parent, future, junior["id"])
    made = await _book(api, parent, past, junior["id"])
    assert made["status"] == "confirmed"
    [past_start] = await _db.db.query("SELECT starts_at AS at FROM sessions WHERE id = $1", [past])
    await _db.db.query(
        "UPDATE sessions SET starts_at = now() - interval '5 days', ends_at = now() - interval '5 days' + interval '1 hour' WHERE id = $1", [past]
    )
    row = await _row(api, coach, junior["id"], True)
    assert row is not None
    [future_start] = await _db.db.query("SELECT starts_at AS at FROM sessions WHERE id = $1", [future])
    assert datetime.fromisoformat(row["nextSessionAt"]) == future_start["at"]
    [moved] = await _db.db.query("SELECT starts_at AS at FROM sessions WHERE id = $1", [past])
    assert datetime.fromisoformat(row["lastEndedAt"]) == moved["at"]
    assert row["lastSessionAt"] is None
    _ = past_start


async def test_cancelled_past_booking_keeps_membership_but_no_last(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach()
    parent, junior = await _junior_family("Eve Cancel", "Noah Kim")
    session_id = await _private(teacher, startDate=world.in_days(6))
    made = await _book(api, parent, session_id, junior["id"])
    await _db.db.query(
        "UPDATE sessions SET starts_at = now() - interval '4 days', ends_at = now() - interval '4 days' + interval '1 hour' WHERE id = $1", [session_id]
    )
    await _db.db.query("UPDATE bookings SET status = 'cancelled' WHERE id = $1", [made["id"]])
    row = await _row(api, coach, junior["id"], False)
    assert row is not None
    assert row["lastEndedAt"] is None


async def test_requested_only_client_absent_from_booked(api: httpx.AsyncClient) -> None:
    teacher, coach = await _coach()
    lesson = await world.lesson(
        teacher,
        kind="group",
        capacity=4,
        priceCents=4000,
        methods=["cash"],
        audience="adults",
        levelSystem="ntrp",
        levelMin=3.5,
        levelMax=4.5,
    )
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [lesson["offering"]["id"]])
    adult = await world.player("Rae Pending")
    made = await api.post("/v1/bookings", headers=keyed(await on_the_phone(adult)), json={"sessionId": session["id"], "method": "cash"})
    assert made.status_code == 201, made.text[:300]
    assert made.json()["booking"]["status"] == "requested"
    adult_id = {"id": await people.player_id(adult["userId"])}
    clients = await _db.db.query("SELECT status FROM clients WHERE provider_id = $1 AND player_id = $2", [teacher["providerId"], adult_id["id"]])
    assert len(clients) == 1
    assert await _row(api, coach, adult_id["id"], True) is None
