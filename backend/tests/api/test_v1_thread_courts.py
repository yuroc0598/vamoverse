from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _court(api: httpx.AsyncClient, coach: dict, name: str, address: str | None = None) -> dict:
    phone = _new(await on_the_phone(coach))
    body: dict = {"name": name}
    if address is not None:
        body["address"] = address
    added = await api.post("/v1/coach/courts", headers=phone, json=body)
    assert added.status_code == 201, added.text[:200]
    return added.json()


async def test_family_reads_thread_coach_courts(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Courts")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Maya Courts")
    first = await _court(api, teacher, "Fremont", "1 Main St")
    second = await _court(api, teacher, "Central Park")
    await api.patch(f"/v1/coach/courts/{second['id']}", headers=await on_the_phone(teacher), json={"active": False})
    third = await _court(api, teacher, "Court 4")
    opened = await api.post("/v1/threads", headers=_new(await on_the_phone(parent)), json={"providerId": teacher["providerId"]})
    assert opened.status_code == 201, opened.text[:200]
    thread_id = opened.json()["threadId"]
    seen = await api.get(f"/v1/threads/{thread_id}/courts", headers=await on_the_phone(parent))
    assert seen.status_code == 200, seen.text[:200]
    assert seen.json()["courts"] == [
        {"id": first["id"], "name": "Fremont", "address": "1 Main St", "latitude": first["latitude"], "longitude": first["longitude"]},
        {"id": third["id"], "name": "Court 4", "address": None, "latitude": third["latitude"], "longitude": third["longitude"]},
    ]
    coach_seen = await api.get(f"/v1/threads/{thread_id}/courts", headers=await on_the_phone(teacher))
    assert [c["name"] for c in coach_seen.json()["courts"]] == ["Fremont", "Court 4"]


async def test_thread_courts_refuses_after_block(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Block")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Maya Block")
    await _court(api, teacher, "Fremont")
    opened = await api.post("/v1/threads", headers=_new(await on_the_phone(parent)), json={"providerId": teacher["providerId"]})
    thread_id = opened.json()["threadId"]
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [parent["userId"], teacher["userId"]])
    seen = await api.get(f"/v1/threads/{thread_id}/courts", headers=await on_the_phone(parent))
    assert seen.status_code == 403


async def test_locations_dedup_court_and_add_home_courts(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Places")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Maya Places")
    fremont = await _court(api, teacher, "Fremont Tennis Center", "1801 Stevenson Blvd, Fremont")
    await db.db.query("UPDATE courts SET latitude = 37.5, longitude = -121.9 WHERE id = $1", [fremont["id"]])
    central = await _court(api, teacher, "Central Park Courts", "Central Park, Fremont")
    await db.db.query("UPDATE courts SET latitude = 37.6, longitude = -122.0 WHERE id = $1", [central["id"]])
    court4 = await _court(api, teacher, "Court 4")
    await db.db.query("UPDATE courts SET latitude = 37.7, longitude = -122.1 WHERE id = $1", [court4["id"]])
    lesson = await world.lesson(
        teacher, title="Placed", kind="group", audience="adults", capacity=8, startTime="18:00", repeat_weekdays=[2], end_date=world.in_days(70)
    )
    await db.db.query("UPDATE offerings SET court_id = $1 WHERE id = $2", [fremont["id"], lesson["offering"]["id"]])
    sessions = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    assert len(sessions) >= 8
    await db.db.query("UPDATE sessions SET court_id = $1 WHERE offering_id = $2", [fremont["id"], lesson["offering"]["id"]])
    [mine] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    for session in sessions[:8]:
        await world.booked(parent, session["id"], playerIds=[mine["id"]], method="cash")
    opened = await api.post("/v1/threads", headers=_new(await on_the_phone(parent)), json={"providerId": teacher["providerId"]})
    thread_id = opened.json()["threadId"]
    seen = await api.get(f"/v1/threads/{thread_id}/locations", headers=await on_the_phone(parent))
    assert seen.status_code == 200, seen.text[:200]
    rows = seen.json()["locations"]
    assert [(r["title"], r["session"]) for r in rows] == [
        ("Fremont Tennis Center", rows[0]["session"]),
        ("Central Park Courts", "Home court"),
        ("Court 4", "Home court"),
    ]
    assert rows[0]["address"] == "1801 Stevenson Blvd, Fremont" and "Private lesson" not in rows[0]["session"] and ", " in rows[0]["session"]
    coach_rows = (await api.get(f"/v1/threads/{thread_id}/locations", headers=await on_the_phone(teacher))).json()["locations"]
    assert [r["title"] for r in coach_rows] == ["Fremont Tennis Center", "Central Park Courts", "Court 4"]


async def test_home_courts_switch_off_hides_them(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Switch")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Maya Switch")
    await _court(api, teacher, "Fremont")
    [only] = await db.db.query("SELECT id FROM courts WHERE provider_id = $1", [teacher["providerId"]])
    await db.db.query("UPDATE courts SET latitude = 37.5, longitude = -121.9 WHERE id = $1", [only["id"]])
    await db.db.query("INSERT INTO profile_line_visibility (owner_user_id, line, visible) VALUES ($1, 'homeCourts', false)", [teacher["userId"]])
    opened = await api.post("/v1/threads", headers=_new(await on_the_phone(parent)), json={"providerId": teacher["providerId"]})
    thread_id = opened.json()["threadId"]
    seen = await api.get(f"/v1/threads/{thread_id}/courts", headers=await on_the_phone(parent))
    assert seen.status_code == 200, seen.text[:200]
    assert seen.json()["courts"] == []
    coach_seen = await api.get(f"/v1/threads/{thread_id}/courts", headers=await on_the_phone(teacher))
    assert [c["name"] for c in coach_seen.json()["courts"]] == ["Fremont"]
    placed = await api.get(f"/v1/threads/{thread_id}/locations", headers=await on_the_phone(parent))
    assert placed.status_code == 200, placed.text[:200]
    assert all(r["session"] != "Home court" for r in placed.json()["locations"])
    coach_placed = await api.get(f"/v1/threads/{thread_id}/locations", headers=await on_the_phone(teacher))
    assert coach_placed.status_code == 200, coach_placed.text[:200]
    assert any(r["session"] == "Home court" for r in coach_placed.json()["locations"])


async def test_locations_name_filter_cap_and_shared_address(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Filtered")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Maya Filtered")
    fremont = await _court(api, teacher, "Fremont Tennis Center", "1801 Stevenson Blvd, Fremont, CA 94538")
    await db.db.query("UPDATE courts SET latitude = 37.5, longitude = -121.9 WHERE id = $1", [fremont["id"]])
    twin = await _court(api, teacher, "Fremont Tennis Center", "999 Elsewhere Ln")
    await db.db.query("UPDATE courts SET latitude = 37.51, longitude = -121.91 WHERE id = $1", [twin["id"]])
    central = await _court(api, teacher, "Central Park Courts", "1 Central Park Dr")
    await db.db.query("UPDATE courts SET latitude = 37.6, longitude = -122.0 WHERE id = $1", [central["id"]])
    fifth = await _court(api, teacher, "Fifth Court", "5 Fifth St")
    await db.db.query("UPDATE courts SET latitude = 37.7, longitude = -122.1 WHERE id = $1", [fifth["id"]])
    sixth = await _court(api, teacher, "Sixth Court", "6 Sixth St")
    await db.db.query("UPDATE courts SET latitude = 37.8, longitude = -122.2 WHERE id = $1", [sixth["id"]])
    court4 = await _court(api, teacher, "Court 4")
    await db.db.query("UPDATE courts SET latitude = 37.5, longitude = -121.9 WHERE id = $1", [court4["id"]])
    twin2 = await _court(api, teacher, "Fremont Tennis Center")
    await db.db.query("UPDATE courts SET latitude = 37.5, longitude = -121.9 WHERE id = $1", [twin2["id"]])
    lesson = await world.lesson(
        teacher, title="Capped", kind="group", audience="adults", capacity=8, startTime="18:00", repeat_weekdays=[2], end_date=world.in_days(70)
    )
    sessions = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    assert len(sessions) >= 4
    [mine] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    for session, court in zip(sessions[:4], (fremont, central, fifth, sixth), strict=True):
        await db.db.query("UPDATE sessions SET court_id = $1 WHERE id = $2", [court["id"], session["id"]])
        await world.booked(parent, session["id"], playerIds=[mine["id"]], method="cash")
    opened = await api.post("/v1/threads", headers=_new(await on_the_phone(parent)), json={"providerId": teacher["providerId"]})
    thread_id = opened.json()["threadId"]
    rows = (await api.get(f"/v1/threads/{thread_id}/locations", headers=await on_the_phone(parent))).json()["locations"]
    dated = [r for r in rows if r["session"] != "Home court"]
    home = [r for r in rows if r["session"] == "Home court"]
    assert [r["title"] for r in dated] == ["Fremont Tennis Center", "Central Park Courts", "Fifth Court"]
    assert {r["title"]: r["address"] for r in home} == {
        "Fremont Tennis Center": "999 Elsewhere Ln",
        "Sixth Court": "6 Sixth St",
        "Court 4": "1801 Stevenson Blvd, Fremont, CA 94538",
    }
