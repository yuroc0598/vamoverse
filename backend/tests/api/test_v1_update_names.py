import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone

_LITE_SQL = (
    'SELECT b.id, b.provider_id AS "providerId", b.player_id AS "playerId", b.player_name AS "playerName",'
    ' b.booked_by_user_id AS "bookedByUserId" FROM bookings b WHERE b.id = $1'
)

_SESSION_SQL = (
    'SELECT s.id, s.provider_id AS "providerId", o.kind, o.title, s.starts_at AS "startsAt", o.timezone,'
    ' u.display_name AS "providerName" FROM sessions s JOIN offerings o ON o.id = s.offering_id'
    " JOIN providers p ON p.id = s.provider_id JOIN users u ON u.id = p.user_id WHERE s.id = $1"
)


def test_refs_for_all_kinds() -> None:
    from app.domains.chat.service.update_copy import refs_for

    assert refs_for("booking_confirmed", {"family": "Dave", "familyId": "usr_1", "item": "Clinic"}) == {"persons": [{"written": "Dave", "userId": "usr_1"}]}
    assert refs_for("invite", {"family": "Maya", "kid": "Maya", "kidId": "ply_2"}) == {"persons": [{"written": "Maya", "playerId": "ply_2"}]}
    assert refs_for("booking_confirmed", {"family": "Dave", "item": "Clinic"}) is None
    assert refs_for("booking_confirmed", {"family": "Dave", "familyId": ""}) is None
    assert refs_for("nope", {"family": "Dave", "familyId": "usr_1"}) is None


async def _line_setup(api: httpx.AsyncClient) -> dict:
    from app.domains.chat.service.threads import direct_thread

    coach = await world.coach()
    assert coach["providerId"] is not None
    maya = await world.player("Maya Old")
    thread = await direct_thread(db.db, coach["providerId"], maya["userId"])
    return {"coach": coach, "maya": maya, "thread": thread}


async def _confirmed_line(api: httpx.AsyncClient, mine: dict[str, str], session_id: str) -> str:
    from uuid import uuid4

    from app.domains.bookings.service.booking_updates import post_booking_confirmed_update

    made = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session_id, "method": "cash"})
    assert made.status_code == 201, made.text[:300]
    booking_id = made.json()["booking"]["id"]
    [lite] = await db.db.query(
        _LITE_SQL,
        [booking_id],
    )
    [session] = await db.db.query(
        _SESSION_SQL,
        [session_id],
    )
    await post_booking_confirmed_update(db.db, lite, session, "family")
    return booking_id


async def _series(coach: dict) -> dict:
    return await world.lesson(coach, kind="group", capacity=8, priceCents=0, startTime="18:00")


async def test_line_shows_new_names(api: httpx.AsyncClient) -> None:
    part = await _line_setup(api)
    coach, maya = part["coach"], part["maya"]
    made = await _series(coach)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [made["offering"]["id"]])
    await _confirmed_line(api, await on_the_phone(maya), session["id"])
    mine = (await api.get(f"/v1/threads/{part['thread']}/messages", headers=await on_the_phone(maya))).json()["messages"]
    assert [m["body"] for m in mine if m["kind"] == "system"] != []
    await db.db.query("UPDATE users SET display_name = 'Maya New' WHERE id = $1", [maya["userId"]])
    await db.db.query("UPDATE users SET display_name = 'Alex New' WHERE id = $1", [coach["userId"]])
    again = (await api.get(f"/v1/threads/{part['thread']}/messages", headers=await on_the_phone(maya))).json()["messages"]
    bodies = [m["body"] for m in again if m["kind"] == "system"]
    assert bodies != []
    assert all("Maya" not in body or "New" in body for body in bodies)
    assert all("Alex Rivera" not in body for body in bodies)


async def test_line_without_refs_keeps_text(api: httpx.AsyncClient) -> None:
    part = await _line_setup(api)
    coach, maya = part["coach"], part["maya"]
    made = await _series(coach)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [made["offering"]["id"]])
    await _confirmed_line(api, await on_the_phone(maya), session["id"])
    rows = await db.db.query("SELECT id, body FROM messages WHERE conversation_id = $1 AND kind = 'update' ORDER BY id", [part["thread"]])
    await db.db.query("UPDATE messages SET update_refs = NULL WHERE conversation_id = $1 AND kind = 'update'", [part["thread"]])
    await db.db.query("UPDATE users SET display_name = 'Maya New' WHERE id = $1", [maya["userId"]])
    again = (await api.get(f"/v1/threads/{part['thread']}/messages", headers=await on_the_phone(maya))).json()["messages"]
    by_id = {r["id"]: r["body"] for r in rows}
    assert [m["body"] for m in again if m["kind"] == "system"] == [by_id[m["id"]] for m in again if m["kind"] == "system"]


async def test_junior_line_shows_new_name(api: httpx.AsyncClient) -> None:
    from app.domains.bookings.service.booking_updates import post_booking_confirmed_update

    coach = await world.coach()
    assert coach["providerId"] is not None
    parent = await world.player("Pat Kid")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    junior = await world.junior(parent, "Kid Old", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    made = await world.lesson(coach, kind="private", capacity=1, priceCents=0, startTime="18:00", audience="all")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [made["offering"]["id"]])
    from uuid import uuid4

    booked = await api.post(
        "/v1/bookings",
        headers={**await on_the_phone(parent), "Idempotency-Key": uuid4().hex},
        json={"sessionId": session["id"], "playerIds": [junior["id"]], "method": "cash"},
    )
    assert booked.status_code == 201, booked.text[:300]
    [lite] = await db.db.query(
        _LITE_SQL,
        [booked.json()["booking"]["id"]],
    )
    [row] = await db.db.query(
        _SESSION_SQL,
        [session["id"]],
    )
    from app.domains.chat.service.threads import direct_thread

    thread = await direct_thread(db.db, coach["providerId"], parent["userId"])
    await post_booking_confirmed_update(db.db, lite, row, "coach")
    mine = (await api.get(f"/v1/threads/{thread}/messages", headers=await on_the_phone(parent))).json()["messages"]
    assert any("Kid" in m["body"] for m in mine if m["kind"] == "system")
    await db.db.query("UPDATE players SET display_name = 'Kid New' WHERE id = $1", [junior["id"]])
    again = (await api.get(f"/v1/threads/{thread}/messages", headers=await on_the_phone(parent))).json()["messages"]
    bodies = [m["body"] for m in again if m["kind"] == "system"]
    assert bodies != []
    assert all("Kid Old" not in body for body in bodies)
