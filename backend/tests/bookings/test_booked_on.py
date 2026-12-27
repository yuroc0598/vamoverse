from __future__ import annotations

from app.core import db
from app.core.ids import new_id
from app.domains.bookings.service import booked_on as booked_on_svc
from app.domains.events.service.family import register_family
from app.domains.events.signup_schemas import NewRegistration
from tests import world


async def _session_id(offering_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    return row["id"]


async def _book_as(parent, session_id: str, name: str, birth_year: int, status: str) -> str:
    junior = await world.junior(parent, name, birth_year)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    placed = await world.booked(parent, session_id, playerIds=[junior["id"]])
    booking_id = placed["booking"]["id"]
    if placed["booking"]["status"] != status:
        await db.db.query("UPDATE bookings SET status = $2, updated_at = now() WHERE id = $1", [booking_id, status])
    return booking_id


async def test_booked_on_lists_booked_players_and_gates_guardian_to_host(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Kim")
    outsider = await world.player("Maya Chen")
    assert teacher["providerId"] is not None
    first = await world.lesson(teacher, audience="all", capacity=10)
    second = await world.lesson(teacher, audience="all", capacity=10, title="Clinic late")
    first_id = await _session_id(first["offering"]["id"])
    second_id = await _session_id(second["offering"]["id"])
    noah = await _book_as(parent, first_id, "Noah", 2016, "confirmed")
    leo = await _book_as(parent, first_id, "Leo", 2017, "invited")
    await _book_as(parent, first_id, "Mia", 2015, "waitlisted")
    await _book_as(parent, first_id, "Zoe", 2012, "cancelled")
    await _book_as(parent, second_id, "Eli", 2013, "confirmed")

    seen = await booked_on_svc.booked_on(db.db, [first_id, second_id], teacher["userId"])
    assert [s["sessionId"] for s in seen] == [first_id, second_id]
    assert [(p["playerName"], p["status"]) for p in seen[0]["players"]] == [("Noah Kim", "confirmed"), ("Leo Kim", "invited")]
    assert seen[0]["players"][0]["bookingId"] == noah
    assert seen[0]["players"][1]["bookingId"] == leo
    for p in seen[0]["players"]:
        assert p["junior"] is True
        assert p["playerUserId"] is None
        assert p["guardianUserId"] == parent["userId"]
        assert p["guardianName"] == "Dave Kim"
    assert [p["playerName"] for p in seen[1]["players"]] == ["Eli Kim"]

    stranger = await booked_on_svc.booked_on(db.db, [first_id], outsider["userId"])
    assert [p["playerName"] for p in stranger[0]["players"]] == ["Noah Kim", "Leo Kim"]
    for p in stranger[0]["players"]:
        assert "playerUserId" not in p
        assert "guardianUserId" not in p
        assert "guardianName" not in p

    missing = await booked_on_svc.booked_on(db.db, ["ses_missing"], teacher["userId"])
    assert missing == [{"sessionId": "ses_missing", "players": []}]
    assert await booked_on_svc.booked_on(db.db, [], teacher["userId"]) == []


async def _register_as(parent, event_id: str, option_id: str, name: str, birth_year: int, status: str) -> str:
    junior = await world.junior(parent, name, birth_year)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    wish = NewRegistration.model_validate({"optionId": option_id, "playerId": junior["id"], "photoConsent": True})
    placed = await register_family(db.db, parent, event_id, wish, new_id("ord"), None)
    reg_id = placed["registration"]["id"]
    if placed["registration"]["status"] != status:
        await db.db.query("UPDATE event_registrations SET status = $2, updated_at = now() WHERE id = $1", [reg_id, status])
    return reg_id


async def test_event_booked_on_lists_signed_up_players_and_gates_guardian_to_hosts(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Kim")
    outsider = await world.player("Maya Chen")
    assert teacher["providerId"] is not None
    camp = await world.camp(teacher, audience="all")
    event_id = camp["event"]["id"]
    option_id = camp["options"][0]["id"]
    noah = await _register_as(parent, event_id, option_id, "Noah", 2016, "confirmed")
    await _register_as(parent, event_id, option_id, "Leo", 2017, "waitlisted")
    await world.registered(outsider, camp)

    seen = await booked_on_svc.event_booked_on(db.db, [event_id], teacher["userId"])
    assert [(p["playerName"], p["status"]) for p in seen[0]["players"]] == [("Noah Kim", "confirmed"), ("Maya Chen", "confirmed")]
    assert seen[0]["players"][0]["registrationId"] == noah
    assert seen[0]["players"][0]["playerUserId"] is None
    assert seen[0]["players"][0]["guardianUserId"] == parent["userId"]
    assert seen[0]["players"][0]["guardianName"] == "Dave Kim"
    assert seen[0]["players"][1]["junior"] is False
    assert seen[0]["players"][1]["playerUserId"] == outsider["userId"]

    stranger = await booked_on_svc.event_booked_on(db.db, [event_id], parent["userId"])
    assert [p["playerName"] for p in stranger[0]["players"]] == ["Noah Kim", "Maya Chen"]
    for p in stranger[0]["players"]:
        assert "playerUserId" not in p
        assert "guardianUserId" not in p
        assert "guardianName" not in p

    assert await booked_on_svc.event_booked_on(db.db, [], teacher["userId"]) == []
