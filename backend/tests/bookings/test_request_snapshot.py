from __future__ import annotations

from collections.abc import Awaitable, Callable
from typing import Any

import pytest

from app.core import db
from app.core.db import tx
from app.core.errors import AppError
from app.domains.bookings.schemas import NewBooking
from app.domains.bookings.service import request_cards as cards_svc
from app.domains.bookings.service import requests as req_svc
from app.domains.bookings.service import roster as roster_svc
from app.domains.bookings.service.booking import book
from app.domains.bookings.service.placing import approve_request
from app.domains.schedule.schemas import UpdateOffering, UpdateSession
from app.domains.schedule.service.offering_edit import update_offering
from app.domains.schedule.service.session_edit import update_session
from tests import world


async def _coach(name: str = "Alex Rivera") -> Any:
    teacher = await world.coach(name)
    stripe = "acct_test_w1_" + "".join(ch for ch in name.lower().replace(" ", "") if ch.isalnum())
    await db.db.query(
        "UPDATE providers SET stripe_account_id = $2, charges_enabled = true, venmo_handle = 'coach', "
        "zelle_contact = 'coach@example.com', safety_status = 'verified' WHERE id = $1",
        [teacher["providerId"], stripe],
    )
    return teacher


async def _court(teacher: Any, name: str) -> str:
    from app.core import ids

    court_id = ids.new_id("crt")
    await db.db.query(
        "INSERT INTO courts (id, provider_id, name, address, latitude, longitude) VALUES ($1, $2, $3, $4, $5, $6)",
        [court_id, teacher["providerId"], name, "1 Court Way", 37.0, -122.0],
    )
    return court_id


async def _level_class(teacher: Any, **changes: Any) -> Any:
    base = {
        "levelSystem": "utr",
        "levelMin": 6,
        "levelMax": 8,
        "priceCents": 4500,
        "methods": ["card", "venmo"],
        "capacity": 8,
        "audience": "all",
        "locationName": "Home Courts",
    }
    base.update(changes)
    return await world.lesson(teacher, **base)


async def _session_id(offering_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    return row["id"]


async def _ask(teacher: Any, payer: Any, session_id: str) -> str:
    made = await world.booked(payer, session_id, method="venmo")
    assert made["booking"]["status"] == "requested"
    return made["booking"]["id"]


async def _player_id(payer: Any) -> str:
    [row] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [payer["userId"]])
    return row["id"]


async def _refuses(teacher: Any, session_id: str, booking_id: str, reason: str) -> None:
    card = await cards_svc.read_join_card(db.db, booking_id, "coach")
    assert card["acceptAllowed"] is False
    with pytest.raises(AppError) as card_accept:
        async with tx() as t:
            await req_svc.accept_join_request(t, booking_id, card["version"], False)
    assert card_accept.value.reason == reason
    with pytest.raises(AppError) as bare_accept:
        async with tx() as t:
            await req_svc.accept_join_request(t, booking_id, None, False)
    assert bare_accept.value.reason == reason
    rows = await roster_svc.list_roster(db.db, teacher["providerId"], session_id)
    assert len(rows) > 0
    with pytest.raises(AppError) as old_approve:
        async with tx() as t:
            await approve_request(t, teacher["providerId"], booking_id, rows[0]["version"], False)
    assert old_approve.value.reason == reason
    with pytest.raises(AppError) as bare_approve:
        async with tx() as t:
            await approve_request(t, teacher["providerId"], booking_id, None, False)
    assert bare_approve.value.reason == reason
    [row] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [booking_id])
    assert row["status"] == "requested"
    assert await db.db.query("SELECT id FROM payments WHERE booking_id = $1", [booking_id]) == []


async def _run_change(name: str, setup: Callable[[Any, str], Awaitable[None]], change: Callable[[Any, Any, str], Awaitable[None]], kind: str) -> None:
    teacher = await _coach(name)
    assert teacher["providerId"] is not None
    court_id = await _court(teacher, "Main Court")
    group = await _level_class(teacher, courtId=court_id)
    session_id = await _session_id(group["offering"]["id"])
    await setup(teacher, session_id)
    booking_id = await _ask(teacher, await world.player("Ask Annie"), session_id)
    [seen] = await db.db.query("SELECT seen_price_cents, seen_starts_at, seen_place FROM bookings WHERE id = $1", [booking_id])
    assert (seen["seen_price_cents"], seen["seen_starts_at"] is not None, seen["seen_place"]) == (4500, True, "Main Court")
    await change(teacher, group, session_id)
    card = await cards_svc.read_join_card(db.db, booking_id, "coach")
    assert card["changed"] is not None and any(c["field"] == kind for c in card["changed"])
    await _refuses(teacher, session_id, booking_id, "request_changed")


async def _noop_setup(teacher: Any, session_id: str) -> None:
    _ = (teacher, session_id)


async def test_price_change_for_the_whole_class_blocks_both_accepts(database: db.Db) -> None:
    async def change(teacher: Any, group: Any, session_id: str) -> None:
        _ = session_id
        await update_offering(db.db, teacher["providerId"], group["offering"]["id"], UpdateOffering.model_validate({"price_cents": 6500}))

    await _run_change("Snap Sam", _noop_setup, change, "price")


async def test_price_change_for_one_date_blocks_both_accepts(database: db.Db) -> None:
    async def change(teacher: Any, group: Any, session_id: str) -> None:
        _ = group
        await update_session(db.db, teacher["providerId"], session_id, UpdateSession.model_validate({"price_cents": 6500}))

    await _run_change("Snap Sal", _noop_setup, change, "price")


async def test_time_change_for_the_whole_class_blocks_both_accepts(database: db.Db) -> None:
    async def change(teacher: Any, group: Any, session_id: str) -> None:
        _ = teacher
        await db.db.query("UPDATE offerings SET start_time = '19:00' WHERE id = $1", [group["offering"]["id"]])
        await db.db.query(
            "UPDATE sessions SET starts_at = starts_at + interval '1 hour', ends_at = ends_at + interval '1 hour' WHERE offering_id = $1",
            [group["offering"]["id"]],
        )
        _ = session_id

    await _run_change("Snap Tess", _noop_setup, change, "time")


async def test_time_change_for_one_date_blocks_both_accepts(database: db.Db) -> None:
    async def change(teacher: Any, group: Any, session_id: str) -> None:
        _ = group
        await update_session(db.db, teacher["providerId"], session_id, UpdateSession.model_validate({"date": world.in_days(4)}), allow_move=True)

    await _run_change("Snap Ted", _noop_setup, change, "time")


async def test_place_change_for_the_whole_class_blocks_both_accepts(database: db.Db) -> None:
    async def change(teacher: Any, group: Any, session_id: str) -> None:
        _ = session_id
        [offering] = await db.db.query("SELECT court_id FROM offerings WHERE id = $1", [group["offering"]["id"]])
        assert offering["court_id"] is not None
        await db.db.query("UPDATE courts SET name = 'Far Courts' WHERE id = $1", [offering["court_id"]])

    await _run_change("Snap Pete", _noop_setup, change, "place")


async def test_place_change_for_one_date_blocks_both_accepts(database: db.Db) -> None:
    async def change(teacher: Any, group: Any, session_id: str) -> None:
        _ = group
        await update_session(db.db, teacher["providerId"], session_id, UpdateSession.model_validate({"location_name": "Far Courts"}))

    await _run_change("Snap Pam", _noop_setup, change, "place")


async def test_terms_change_blocks_both_accepts(database: db.Db) -> None:
    async def setup(teacher: Any, session_id: str) -> None:
        _ = session_id
        await db.db.query("UPDATE providers SET cancel_window_hours = 24 WHERE id = $1", [teacher["providerId"]])

    async def change(teacher: Any, group: Any, session_id: str) -> None:
        _ = (group, session_id)
        await db.db.query("UPDATE providers SET cancel_window_hours = 48 WHERE id = $1", [teacher["providerId"]])

    await _run_change("Snap Tom", setup, change, "terms")


async def test_child_price_changes_block_both_accepts(database: db.Db) -> None:
    for name, scope in (("Snap Mom", "whole"), ("Snap Dad", "date")):
        teacher = await _coach(name)
        assert teacher["providerId"] is not None
        court_id = await _court(teacher, "Main Court")
        group = await _level_class(teacher, courtId=court_id)
        session_id = await _session_id(group["offering"]["id"])
        parent = await world.player("Pat Parent")
        await world.junior(parent, "Kim Kid", 2015)
        [kid] = await db.db.query("SELECT id FROM players WHERE guardian_user_id = $1 AND removed_at IS NULL", [parent["userId"]])
        await db.db.query("UPDATE players SET tier = 'beginner', utr_singles = 2.0 WHERE id = $1", [kid["id"]])
        made = await world.booked(parent, session_id, method="venmo", playerIds=[kid["id"]], requestPlayerIds=[kid["id"]])
        assert len(made["requested"]) == 1
        booking_id = made["requested"][0]["id"]
        [seen] = await db.db.query("SELECT seen_price_cents FROM bookings WHERE id = $1", [booking_id])
        assert seen["seen_price_cents"] == 4500
        if scope == "whole":
            await update_offering(db.db, teacher["providerId"], group["offering"]["id"], UpdateOffering.model_validate({"price_cents": 6500}))
        else:
            await update_session(db.db, teacher["providerId"], session_id, UpdateSession.model_validate({"price_cents": 6500}))
        card = await cards_svc.read_join_card(db.db, booking_id, "coach")
        assert card["changed"] is not None
        await _refuses(teacher, session_id, booking_id, "request_changed")


async def test_reask_after_a_price_change_bills_once_at_the_new_price(database: db.Db) -> None:
    teacher = await _coach("Snap Reb")
    assert teacher["providerId"] is not None
    group = await _level_class(teacher)
    session_id = await _session_id(group["offering"]["id"])
    payer = await world.player("Re Rita")
    booking_id = await _ask(teacher, payer, session_id)
    await update_session(db.db, teacher["providerId"], session_id, UpdateSession.model_validate({"price_cents": 6500}))
    card = await cards_svc.read_join_card(db.db, booking_id, "coach")
    with pytest.raises(AppError) as refused:
        async with tx() as t:
            await req_svc.accept_join_request(t, booking_id, card["version"], False)
    assert refused.value.reason == "request_changed"
    quote = await cards_svc.read_join_quote(db.db, session_id, await _player_id(payer))
    assert quote["priceCents"] == 6500
    from app.core import ids

    reasked = await book(
        db.db,
        payer,
        NewBooking.model_validate({"sessionId": session_id, "method": "venmo", "version": quote["version"], "supersedesRequestId": booking_id}),
        ids.new_id("ord"),
    )
    new_id = reasked["booking"]["id"]
    assert new_id != booking_id
    done = await cards_svc.read_join_card(db.db, new_id, "coach")
    assert done["verified"] is True and done["changed"] is None
    async with tx() as t:
        await req_svc.accept_join_request(t, new_id, done["version"], False)
    [old] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [booking_id])
    [new] = await db.db.query("SELECT status, payment_status, price_cents FROM bookings WHERE id = $1", [new_id])
    assert old["status"] == "superseded"
    assert (new["status"], new["payment_status"], new["price_cents"]) == ("confirmed", "due", 6500)
    assert await db.db.query("SELECT id FROM payments WHERE booking_id = $1", [new_id]) == []


async def test_request_without_a_snapshot_is_not_verified(database: db.Db) -> None:
    teacher = await _coach("Snap Old")
    assert teacher["providerId"] is not None
    group = await _level_class(teacher)
    session_id = await _session_id(group["offering"]["id"])
    booking_id = await _ask(teacher, await world.player("Old Ollie"), session_id)
    await db.db.query(
        "UPDATE bookings SET seen_starts_at = NULL, seen_place = NULL, seen_price_cents = NULL, seen_cancel_window_hours = NULL WHERE id = $1",
        [booking_id],
    )
    card = await cards_svc.read_join_card(db.db, booking_id, "coach")
    assert card["verified"] is False
    assert card["acceptAllowed"] is False
    assert card["changedNote"] is not None and "ask again" in card["changedNote"]
    family = await cards_svc.read_join_card(db.db, booking_id, "family")
    assert family["changedNote"] is not None and "ask again" in family["changedNote"]
    await _refuses(teacher, session_id, booking_id, "not_verified")
    [row] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [booking_id])
    assert row["status"] == "requested"
    wait_id = await _ask(teacher, await world.player("Wait Wendy"), session_id)
    await db.db.query(
        "UPDATE bookings SET seen_starts_at = NULL, seen_place = NULL, seen_price_cents = NULL, seen_cancel_window_hours = NULL WHERE id = $1",
        [wait_id],
    )
    wait_card = await cards_svc.read_join_card(db.db, wait_id, "coach")
    async with tx() as t:
        moved = await req_svc.waitlist_join_request(t, wait_id, wait_card["version"])
    assert moved["state"] == "waitlisted"
    decline_id = await _ask(teacher, await world.player("Dec Dan"), session_id)
    await db.db.query(
        "UPDATE bookings SET seen_starts_at = NULL, seen_place = NULL, seen_price_cents = NULL, seen_cancel_window_hours = NULL WHERE id = $1",
        [decline_id],
    )
    decline_card = await cards_svc.read_join_card(db.db, decline_id, "coach")
    async with tx() as t:
        declined = await req_svc.decline_join_request(t, decline_id, decline_card["version"])
    assert declined["state"] == "declined"


async def test_coach_removed_request_reads_removed_on_the_card(database: db.Db) -> None:
    teacher = await _coach("Snap Rem")
    assert teacher["providerId"] is not None
    group = await _level_class(teacher)
    session_id = await _session_id(group["offering"]["id"])
    booking_id = await _ask(teacher, await world.player("Rem Ruby"), session_id)
    card = await cards_svc.read_join_card(db.db, booking_id, "coach")
    async with tx() as t:
        await req_svc.waitlist_join_request(t, booking_id, card["version"])
    place = await cards_svc.read_wait_place(db.db, booking_id, "coach")
    async with tx() as t:
        await req_svc.remove_from_waitlist(t, booking_id, place["version"])
    coach_card = await cards_svc.read_join_card(db.db, booking_id, "coach")
    assert (coach_card["state"], coach_card["endReason"]) == ("withdrawn", "removed")
    family_card = await cards_svc.read_join_card(db.db, booking_id, "family")
    assert (family_card["state"], family_card["endReason"]) == ("withdrawn", "removed")
