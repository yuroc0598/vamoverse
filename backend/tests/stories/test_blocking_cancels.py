from uuid import uuid4

import httpx

from app.core import db
from app.domains.students.service.blocks import pair_block_state
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import keyed


async def test_coach_block_cancels_open_booking_and_hold(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    person, _ = await people.player("Maya Chen")
    await people.make_client(api, teacher, person)
    [player_id] = await database.query("SELECT id FROM players WHERE user_id = $1", [person["userId"]])
    lesson = await world.lesson(teacher, title="Drills", startDate=world.in_days(3))
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [lesson["offering"]["id"]])
    invited = await api.post(f"/v1/coach/sessions/{session['id']}/invites", headers=thead, json={"playerId": player_id["id"]}, timeout=120.0)
    assert invited.status_code == 201, invited.text[:300]
    made = await world.camp(teacher)
    reg = await world.registered(person, made, optionId=made["options"][0]["id"], playerId=player_id["id"], method="cash")
    reg_id = reg["registration"]["id"]
    await database.query("UPDATE event_registrations SET status = 'held' WHERE id = $1", [reg_id])
    started = await api.post("/v1/threads", headers=keyed(await on_the_phone(person)), json={"providerId": teacher["providerId"]}, timeout=120.0)
    assert started.status_code == 201, started.text[:300]
    thread_id = started.json()["threadId"]
    reported = await api.post(
        f"/v1/threads/{thread_id}/report",
        headers={**keyed(await on_the_phone(person)), "Idempotency-Key": uuid4().hex},
        json={},
        timeout=120.0,
    )
    assert reported.status_code == 204, reported.text[:300]
    blocked = await api.put(f"/v1/threads/{thread_id}/block", headers=thead, timeout=120.0)
    assert blocked.status_code == 204, blocked.text[:300]
    [booking] = await database.query("SELECT status FROM bookings WHERE id = $1", [invited.json()["bookingId"]])
    assert booking["status"] == "expired"
    [registration] = await database.query("SELECT status FROM event_registrations WHERE id = $1", [reg_id])
    assert registration["status"] == "expired"
    denied = await api.post(f"/v1/coach/sessions/{session['id']}/invites", headers=thead, json={"playerId": player_id["id"]}, timeout=120.0)
    assert denied.status_code == 403, denied.text[:300]
    assert denied.json()["error"]["details"] == {"reason": "not_connected"}
    unblocked = await api.delete(f"/v1/threads/{thread_id}/block", headers=thead, timeout=120.0)
    assert unblocked.status_code == 204, unblocked.text[:300]
    [pair] = await database.query("SELECT count(*)::int AS n FROM provider_blocks WHERE provider_id = $1", [teacher["providerId"]])
    assert pair["n"] == 0


async def test_user_blocked_coach_cannot_add_player(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    person, _ = await people.player("Maya Chen")
    await people.make_client(api, teacher, person)
    [player_id] = await database.query("SELECT id FROM players WHERE user_id = $1", [person["userId"]])
    lesson = await world.lesson(teacher, title="Drills", startDate=world.in_days(3))
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [lesson["offering"]["id"]])
    await database.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [person["userId"], teacher["userId"]])
    denied = await api.post(f"/v1/coach/sessions/{session['id']}/players", headers=thead, json={"playerId": player_id["id"]}, timeout=120.0)
    assert denied.status_code == 403, denied.text[:300]


async def test_user_blocked_coach_cannot_be_booked(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await people.coach()
    person, _ = await people.player("Maya Chen")
    await people.make_client(api, teacher, person)
    lesson = await world.lesson(teacher, title="Drills", startDate=world.in_days(3))
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [lesson["offering"]["id"]])
    await database.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [person["userId"], teacher["userId"]])
    denied = await api.post("/v1/bookings", headers=keyed(await on_the_phone(person)), json={"sessionId": session["id"], "method": "cash"}, timeout=120.0)
    assert denied.status_code == 403, denied.text[:300]
    assert denied.json()["error"]["details"] == {"reason": "blocked_pair"}


async def test_player_block_and_unblock(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await people.coach()
    person, _ = await people.player("Maya Chen")
    await people.make_client(api, teacher, person)
    started = await api.post("/v1/threads", headers=keyed(await on_the_phone(person)), json={"providerId": teacher["providerId"]}, timeout=120.0)
    assert started.status_code == 201, started.text[:300]
    thread_id = started.json()["threadId"]
    blocked = await api.put(f"/v1/threads/{thread_id}/block", headers=keyed(await on_the_phone(person)), timeout=120.0)
    assert blocked.status_code == 204, blocked.text[:300]
    [row] = await database.query("SELECT count(*)::int AS n FROM user_blocks WHERE blocker_user_id = $1", [person["userId"]])
    assert row["n"] == 1
    unblocked = await api.delete(f"/v1/threads/{thread_id}/block", headers=keyed(await on_the_phone(person)), timeout=120.0)
    assert unblocked.status_code == 204, unblocked.text[:300]
    [gone] = await database.query("SELECT count(*)::int AS n FROM user_blocks WHERE blocker_user_id = $1", [person["userId"]])
    assert gone["n"] == 0


async def test_pair_state_with_self_is_none(database: db.Db) -> None:

    person, _ = await people.player("Maya Chen")
    assert await pair_block_state(database, person["userId"], person["userId"]) == "none"
