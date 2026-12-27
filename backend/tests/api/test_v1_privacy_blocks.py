import httpx

from app.core import db
from app.domains.students.service.my_coaches import join_coach
from tests import world
from tests.api.people import on_the_phone
from tests.api.test_v1_boundary import _picture

CLIENTS = "/v1/coach/clients"


async def _client_of(teacher: dict, player: dict) -> str:
    [prow] = await db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    [plrow] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [player["userId"]])
    await join_coach(player, prow["code"], plrow["id"])
    return plrow["id"]


async def _block(blocker: str, blocked: str) -> None:
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [blocker, blocked])


async def _unblock(blocker: str, blocked: str) -> None:
    await db.db.query("DELETE FROM user_blocks WHERE blocker_user_id = $1 AND blocked_user_id = $2", [blocker, blocked])


async def _kid_with_photo(api: httpx.AsyncClient) -> tuple[dict, dict, dict, str]:
    teacher = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE user_id = $1", [teacher["userId"]])
    parent = await world.player("Dan Parent")
    kid = await world.junior(parent, "Kid Parent", 2015)
    await db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    offering = await world.lesson(teacher, audience="all", capacity=4)
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering["offering"]["id"]])
    await world.booked(parent, rows[0]["id"], playerIds=[kid["id"]])
    put = await api.put(f"/v1/players/{kid['id']}/photo", headers=await on_the_phone(parent), json={"image": _picture()})
    assert put.status_code == 200
    return teacher, parent, kid, put.json()["photoUrl"]


async def test_kid_photo_closes_on_block_either_way(api: httpx.AsyncClient) -> None:
    teacher, parent, _, url = await _kid_with_photo(api)
    coach = await on_the_phone(teacher)
    assert (await api.get(url, headers=coach)).status_code == 200
    await _block(parent["userId"], teacher["userId"])
    assert (await api.get(url, headers=coach)).status_code == 404
    await _unblock(parent["userId"], teacher["userId"])
    assert (await api.get(url, headers=coach)).status_code == 200
    await _block(teacher["userId"], parent["userId"])
    assert (await api.get(url, headers=coach)).status_code == 404


async def test_progress_404s_for_coach_on_block_either_way(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Coach Carter")
    payer = await world.player("Payer Pat")
    player_id = await _client_of(teacher, payer)
    coach = await on_the_phone(teacher)
    assert (await api.get(f"/v1/players/{player_id}/progress", headers=coach)).status_code == 200
    await _block(payer["userId"], teacher["userId"])
    assert (await api.get(f"/v1/players/{player_id}/progress", headers=coach)).status_code == 404
    await _unblock(payer["userId"], teacher["userId"])
    await _block(teacher["userId"], payer["userId"])
    assert (await api.get(f"/v1/players/{player_id}/progress", headers=coach)).status_code == 404


async def test_family_kids_is_gone(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Coach List")
    headers = await on_the_phone(teacher)
    player = await world.player("Robin Client")
    player_id = await _client_of(teacher, player)
    listed = (await api.get(CLIENTS, headers=headers)).json()
    assert listed["items"] and all("familyKids" not in row for row in listed["items"])
    assert "familyKids" not in (await api.get(f"{CLIENTS}/{player_id}", headers=headers)).json()


async def test_blocked_family_leaves_unless_open_or_owed(api: httpx.AsyncClient) -> None:
    from uuid import uuid4

    teacher = await world.coach("Coach List")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    headers = await on_the_phone(teacher)
    gone_parent = await world.player("Gone Parent")
    gone_id = await _client_of(teacher, gone_parent)
    kept_parent = await world.player("Kept Parent")
    kept_id = await _client_of(teacher, kept_parent)
    owed_parent = await world.player("Owed Parent")
    owed_id = await _client_of(teacher, owed_parent)
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=4000, methods=["cash"], audience="all")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    kept_phone = await on_the_phone(kept_parent)
    made = await api.post(
        "/v1/bookings", headers={**kept_phone, "Idempotency-Key": uuid4().hex}, json={"sessionId": session["id"], "playerIds": [kept_id], "method": "cash"}
    )
    assert made.status_code == 201, made.text[:200]
    owed_phone = await on_the_phone(owed_parent)
    old = await world.lesson(teacher, kind="private", capacity=1, priceCents=4000, methods=["cash"], audience="all", startTime="19:00")
    [past] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [old["offering"]["id"]])
    made = await api.post(
        "/v1/bookings", headers={**owed_phone, "Idempotency-Key": uuid4().hex}, json={"sessionId": past["id"], "playerIds": [owed_id], "method": "cash"}
    )
    assert made.status_code == 201, made.text[:300]
    await db.db.query("UPDATE sessions SET starts_at = starts_at - interval '9 days', ends_at = ends_at - interval '9 days' WHERE id = $1", [past["id"]])
    assert (await api.get(CLIENTS, headers=headers)).json()["items"]
    await _block(gone_parent["userId"], teacher["userId"])
    await _block(teacher["userId"], kept_parent["userId"])
    await _block(owed_parent["userId"], teacher["userId"])
    names = [row["playerId"] for row in (await api.get(CLIENTS, headers=headers)).json()["items"]]
    assert gone_id not in names
    assert kept_id in names
    [owed_row] = [row for row in (await api.get(CLIENTS, headers=headers)).json()["items"] if row["playerId"] == owed_id]
    assert owed_row["owedCents"] > 0


async def test_city_off_hides_area_but_keeps_rating(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Coach List")
    headers = await on_the_phone(teacher)
    player = await world.player("Robin Client")
    player_id = await _client_of(teacher, player)
    await db.db.query("UPDATE users SET city = 'Fremont' WHERE id = $1", [player["userId"]])
    await db.db.query("UPDATE players SET ntrp = 4.0 WHERE id = $1", [player_id])
    [row] = [r for r in (await api.get(CLIENTS, headers=headers)).json()["items"] if r["playerId"] == player_id]
    assert row["area"] == "Fremont"
    mine = await on_the_phone(player)
    assert (await api.patch("/v1/me/profile-visibility", headers=mine, json={"city": False})).status_code == 200
    [row] = [r for r in (await api.get(CLIENTS, headers=headers)).json()["items"] if r["playerId"] == player_id]
    assert row["area"] is None
    assert row["ratingText"] is not None
    page = (await api.get(f"{CLIENTS}/{player_id}", headers=headers)).json()
    assert page["area"] is None
    assert page["ratingText"] is not None
