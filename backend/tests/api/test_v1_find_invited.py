from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


async def _class(api: httpx.AsyncClient) -> tuple[dict, dict[str, str], list[str]]:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    phone = await on_the_phone(teacher)
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    lesson = await world.lesson(
        teacher,
        kind="group",
        title="Friday Group",
        capacity=8,
        priceCents=4000,
        methods=["cash"],
        audience="all",
        repeatWeekdays=[world.weekday_in(2)],
        endDate=world.in_days(16),
    )
    sessions = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    return teacher, phone, [s["id"] for s in sessions]


async def _player_id(user_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [user_id])
    return row["id"]


async def _student(api: httpx.AsyncClient, teacher: dict, coach_phone: dict[str, str], name: str) -> tuple[dict, dict[str, str]]:
    player = await world.player(name)
    phone = await on_the_phone(player)
    other = await world.lesson(teacher, kind="group", title="Other Clinic", capacity=8, priceCents=100, methods=["cash"], audience="all")
    [first] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [other["offering"]["id"]])
    prior = await api.post("/v1/bookings", headers={**phone, "Idempotency-Key": uuid4().hex}, json={"sessionId": first["id"], "method": "cash"})
    assert prior.status_code == 201, prior.text[:200]
    return player, phone


async def _invite(api: httpx.AsyncClient, coach_phone: dict[str, str], session_id: str, player_id: str) -> str:
    invited = await api.post(f"/v1/coach/sessions/{session_id}/invites", headers={**coach_phone, "Idempotency-Key": uuid4().hex}, json={"playerId": player_id})
    assert invited.status_code == 201, invited.text[:200]
    return invited.json()["bookingId"]


async def test_find_card_shows_invite_with_hold_and_link(api: httpx.AsyncClient) -> None:
    teacher, coach_phone, sessions = await _class(api)
    maya, maya_phone = await _student(api, teacher, coach_phone, "Maya Chen")
    booking_id = await _invite(api, coach_phone, sessions[0], await _player_id(maya["userId"]))
    cards = (await api.get("/v1/search", headers=maya_phone, params={"q": "Friday"})).json()["sessions"]
    [card] = [c for c in cards if c.get("title") == "Friday Group"]
    assert card["invited"] is True
    [entry] = card["invitedPlayers"]
    assert entry["playerId"] == await _player_id(maya["userId"])
    assert entry["bookingId"] == booking_id
    assert entry["inviteLink"] == f"/b/{booking_id}"
    assert entry["holdUntil"] is not None
    assert entry["holdText"].startswith("Confirm by ")


async def test_find_card_hides_invite_from_others(api: httpx.AsyncClient) -> None:
    teacher, coach_phone, sessions = await _class(api)
    maya, _ = await _student(api, teacher, coach_phone, "Maya Chen")
    await _invite(api, coach_phone, sessions[0], await _player_id(maya["userId"]))
    stranger = await on_the_phone(await world.player("Sam Lee"))
    cards = (await api.get("/v1/search", headers=stranger, params={"q": "Friday"})).json()["sessions"]
    [card] = [c for c in cards if c.get("title") == "Friday Group"]
    assert card["invited"] is False
    assert card["invitedPlayers"] == []


async def test_find_card_names_two_invited_children(api: httpx.AsyncClient) -> None:
    teacher, coach_phone, sessions = await _class(api)
    dave = await world.player("Dave Kim")
    dave_phone = await on_the_phone(dave)
    noah = await world.junior(dave, "Noah Kim", 2015)
    leo = await world.junior(dave, "Leo Kim", 2017)
    other = await world.lesson(teacher, kind="group", title="Other Clinic", capacity=8, priceCents=100, methods=["cash"], audience="all")
    [first] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [other["offering"]["id"]])
    for kid in (noah, leo):
        prior = await api.post(
            "/v1/bookings", headers={**dave_phone, "Idempotency-Key": uuid4().hex}, json={"sessionId": first["id"], "playerIds": [kid["id"]], "method": "cash"}
        )
        assert prior.status_code == 201, prior.text[:200]
        await _invite(api, coach_phone, sessions[0], kid["id"])
    cards = (await api.get("/v1/search", headers=dave_phone, params={"q": "Friday"})).json()["sessions"]
    [card] = [c for c in cards if c.get("title") == "Friday Group"]
    assert card["invited"] is True
    assert sorted(e["name"] for e in card["invitedPlayers"]) == ["Leo Kim", "Noah Kim"]
    assert len({e["bookingId"] for e in card["invitedPlayers"]}) == 2


async def test_session_page_shows_invite(api: httpx.AsyncClient) -> None:
    teacher, coach_phone, sessions = await _class(api)
    maya, maya_phone = await _student(api, teacher, coach_phone, "Maya Chen")
    booking_id = await _invite(api, coach_phone, sessions[0], await _player_id(maya["userId"]))
    view = (await api.get(f"/v1/sessions/{sessions[0]}", headers=maya_phone)).json()
    assert view["invited"] is True
    [entry] = view["invitedPlayers"]
    assert entry["bookingId"] == booking_id
    assert entry["inviteLink"] == f"/b/{booking_id}"
    assert entry["holdUntil"] is not None


async def test_invited_player_keeps_single_seat_on_rebook_or_waitlist(api: httpx.AsyncClient) -> None:
    teacher, coach_phone, sessions = await _class(api)
    maya, maya_phone = await _student(api, teacher, coach_phone, "Maya Chen")
    booking_id = await _invite(api, coach_phone, sessions[0], await _player_id(maya["userId"]))
    again = await api.post("/v1/bookings", headers={**maya_phone, "Idempotency-Key": uuid4().hex}, json={"sessionId": sessions[0], "method": "cash"})
    assert again.status_code == 409, again.text[:200]
    assert again.json()["error"]["details"] == {"reason": "already_invited", "bookingId": booking_id, "playerId": await _player_id(maya["userId"])}
    wait = await api.post(
        "/v1/bookings",
        headers={**maya_phone, "Idempotency-Key": uuid4().hex},
        json={"sessionId": sessions[0], "waitlistPlayerIds": [await _player_id(maya["userId"])], "method": "cash"},
    )
    assert wait.status_code == 409, wait.text[:200]
    rows = await db.db.query("SELECT id, status FROM bookings WHERE session_id = $1 AND player_id = $2", [sessions[0], await _player_id(maya["userId"])])
    assert [(r["id"], r["status"]) for r in rows] == [(booking_id, "invited")]


async def test_coach_page_group_shows_invite(api: httpx.AsyncClient) -> None:
    teacher, coach_phone, sessions = await _class(api)
    [row] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    maya, maya_phone = await _student(api, teacher, coach_phone, "Maya Chen")
    booking_id = await _invite(api, coach_phone, sessions[0], await _player_id(maya["userId"]))
    page = (await api.get(f"/v1/coaches/{row['slug']}", headers=maya_phone)).json()
    [group] = [g for g in page["groups"] if g["title"] == "Friday Group"]
    assert group["invited"] is True
    [entry] = group["invitedPlayers"]
    assert entry["bookingId"] == booking_id
    assert entry["inviteLink"] == f"/b/{booking_id}"
    assert entry["holdUntil"] is not None


async def test_coach_page_group_hides_invite_from_others(api: httpx.AsyncClient) -> None:
    teacher, coach_phone, sessions = await _class(api)
    [row] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    maya, _ = await _student(api, teacher, coach_phone, "Maya Chen")
    await _invite(api, coach_phone, sessions[0], await _player_id(maya["userId"]))
    stranger = await on_the_phone(await world.player("Sam Lee"))
    page = (await api.get(f"/v1/coaches/{row['slug']}", headers=stranger)).json()
    [group] = [g for g in page["groups"] if g["title"] == "Friday Group"]
    assert group["invited"] is False
    assert group["invitedPlayers"] == []
