from __future__ import annotations

from typing import Any

from app.core import db
from app.core.db import tx
from app.domains.bookings.service import request_cards as cards_svc
from app.domains.bookings.service import requests as req_svc
from app.shared import time as time_lib
from app.shared.names import first_name
from tests import world


async def _coach(name: str = "Alex Rivera") -> Any:
    teacher = await world.coach(name)
    stripe = "acct_test_w1_" + "".join(ch for ch in name.lower().replace(" ", "") if ch.isalnum())
    await db.db.query(
        "UPDATE providers SET stripe_account_id = $2, charges_enabled = true, venmo_handle = 'coach', zelle_contact = 'coach@example.com' WHERE id = $1",
        [teacher["providerId"], stripe],
    )
    return teacher


async def _session_id(offering_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    return row["id"]


async def _full_class(teacher: Any) -> str:
    group = await world.lesson(teacher, capacity=1, priceCents=4000, methods=["venmo"])
    session_id = await _session_id(group["offering"]["id"])
    await world.booked(await world.player("Seat Sam"), session_id, method="venmo")
    return session_id


async def test_joining_the_waitlist_opens_the_one_to_one_chat(database: db.Db) -> None:
    teacher = await _coach()
    assert teacher["providerId"] is not None
    session_id = await _full_class(teacher)
    waiter = await world.player("Wait Wanda")
    made = await world.booked(waiter, session_id, method="venmo")
    assert made["booking"]["status"] == "waitlisted"
    [thread] = await db.db.query(
        "SELECT id FROM conversations WHERE provider_id = $1 AND direct_user_id = $2 AND kind = 'direct'",
        [teacher["providerId"], waiter["userId"]],
    )
    posted = await db.db.query(
        "SELECT audience, body, update_refs FROM messages WHERE conversation_id = $1 AND kind = 'update' AND update_kind = 'waitlist' AND event_key = $2",
        [thread["id"], f"waitlist:{made['booking']['id']}:spot"],
    )
    assert {p["audience"] for p in posted} == {"coach", "others"}
    assert all(not any("playerId" in person for person in (p["update_refs"] or {}).get("persons", [])) for p in posted)


async def test_joining_for_a_child_carries_the_waiter(database: db.Db) -> None:
    teacher = await _coach("Join June")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(teacher, capacity=1, priceCents=4000, methods=["venmo"], audience="all")
    session_id = await _session_id(group["offering"]["id"])
    await world.booked(await world.player("Seat Sam"), session_id, method="venmo")
    parent = await world.player("Pat Parent")
    await world.junior(parent, "Kim Kid", 2015)
    [kid] = await db.db.query("SELECT id FROM players WHERE guardian_user_id = $1 AND removed_at IS NULL ORDER BY id", [parent["userId"]])
    made = await world.booked(parent, session_id, method="venmo", waitlistPlayerIds=[kid["id"]])
    assert len(made["waitlisted"]) == 1
    booking_id = made["waitlisted"][0]["id"]
    [thread] = await db.db.query(
        "SELECT id FROM conversations WHERE provider_id = $1 AND direct_user_id = $2 AND kind = 'direct'",
        [teacher["providerId"], parent["userId"]],
    )
    posted = await db.db.query(
        "SELECT audience, update_refs FROM messages WHERE conversation_id = $1 AND kind = 'update' AND update_kind = 'waitlist' AND event_key = $2",
        [thread["id"], f"waitlist:{booking_id}:spot"],
    )
    assert {p["audience"] for p in posted} == {"coach", "others"}
    [row] = await db.db.query("SELECT player_id, player_name FROM bookings WHERE id = $1", [booking_id])
    for p in posted:
        persons = (p["update_refs"] or {}).get("persons", [])
        assert {"written": first_name(row["player_name"]), "playerId": row["player_id"]} in persons


async def test_leaving_the_waitlist_posts_on_both_sides(database: db.Db) -> None:
    teacher = await _coach("Leave Len")
    assert teacher["providerId"] is not None
    session_id = await _full_class(teacher)
    waiter = await world.player("Wait Wanda")
    made = await world.booked(waiter, session_id, method="venmo")
    booking_id = made["booking"]["id"]
    place = await cards_svc.read_wait_place(db.db, booking_id, "family")
    async with tx() as t:
        await req_svc.leave_waitlist(t, booking_id, place["version"])
    [thread] = await db.db.query(
        "SELECT id FROM conversations WHERE provider_id = $1 AND direct_user_id = $2 AND kind = 'direct'",
        [teacher["providerId"], waiter["userId"]],
    )
    posted = await db.db.query(
        "SELECT audience, body, subject_type, subject_id, update_refs FROM messages"
        " WHERE conversation_id = $1 AND kind = 'update' AND update_kind = 'waitlist_left'",
        [thread["id"]],
    )
    assert {p["audience"] for p in posted} == {"coach", "others"}
    assert all(not any("playerId" in person for person in (p["update_refs"] or {}).get("persons", [])) for p in posted)
    bodies = {p["audience"]: p["body"] for p in posted}
    [session] = await db.db.query("SELECT s.starts_at, o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1", [session_id])
    day = time_lib.format_date_time(session["starts_at"], session["timezone"], {"hour": None, "minute": None})
    assert bodies["coach"] == f"Wait left the waitlist for Clinic on {day}."
    assert bodies["others"] == f"You left the waitlist for Clinic on {day}."
    assert {(p["subject_type"], p["subject_id"]) for p in posted} == {("session", session_id)}


async def test_leaving_for_one_of_two_children_posts(database: db.Db) -> None:
    teacher = await _coach("Leave Lara")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(teacher, capacity=1, priceCents=4000, methods=["venmo"], audience="all")
    session_id = await _session_id(group["offering"]["id"])
    await world.booked(await world.player("Seat Sam"), session_id, method="venmo")
    parent = await world.player("Pat Parent")
    await world.junior(parent, "Kim Kid", 2015)
    await world.junior(parent, "Kai Kid", 2016)
    kids = await db.db.query("SELECT id FROM players WHERE guardian_user_id = $1 AND removed_at IS NULL ORDER BY id", [parent["userId"]])
    made = await world.booked(parent, session_id, method="venmo", waitlistPlayerIds=[kids[0]["id"], kids[1]["id"]])
    assert len(made["waitlisted"]) == 2
    leaving_id = made["waitlisted"][0]["id"]
    place = await cards_svc.read_wait_place(db.db, leaving_id, "family")
    async with tx() as t:
        await req_svc.leave_waitlist(t, leaving_id, place["version"])
    [thread] = await db.db.query(
        "SELECT id FROM conversations WHERE provider_id = $1 AND direct_user_id = $2 AND kind = 'direct'",
        [teacher["providerId"], parent["userId"]],
    )
    posted = await db.db.query(
        "SELECT audience, update_refs FROM messages WHERE conversation_id = $1 AND kind = 'update' AND update_kind = 'waitlist_left'",
        [thread["id"]],
    )
    assert {p["audience"] for p in posted} == {"coach", "others"}
    [left] = await db.db.query("SELECT player_id, player_name FROM bookings WHERE id = $1", [leaving_id])
    for p in posted:
        persons = (p["update_refs"] or {}).get("persons", [])
        assert {"written": first_name(left["player_name"]), "playerId": left["player_id"]} in persons
    [staying] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [made["waitlisted"][1]["id"]])
    assert staying["status"] == "waitlisted"
