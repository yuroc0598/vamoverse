from __future__ import annotations

from typing import Any

from app.core import db
from app.core.db import tx
from app.domains.bookings.service import request_cards as cards_svc
from app.domains.bookings.service import requests as req_svc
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


async def _ask(teacher: Any, payer: Any, session_id: str) -> str:
    made = await world.booked(payer, session_id, method="venmo", requestPlayerIds=[(await _self_player(payer))])
    return made["booking"]["id"]


async def _self_player(payer: Any) -> str:
    [row] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL ORDER BY created_at LIMIT 1", [payer["userId"]])
    return row["id"]


async def test_taken_back_request_reads_taken_back(database: db.Db) -> None:
    teacher = await _coach()
    group = await world.lesson(teacher, levelSystem="utr", levelMin=6, levelMax=8, priceCents=4500, methods=["venmo"], capacity=8)
    session_id = await _session_id(group["offering"]["id"])
    payer = await world.player("Taking Tina")
    booking_id = await _ask(teacher, payer, session_id)
    card = await cards_svc.read_join_card(db.db, booking_id, "family")
    async with tx() as t:
        await req_svc.take_back_request(t, booking_id, card["version"])
    place = await cards_svc.read_wait_place(db.db, booking_id, "family")
    assert (place["state"], place["endReason"]) == ("ended", "taken_back")
    assert place["supersededBy"] is None


async def test_declined_request_reads_declined(database: db.Db) -> None:
    teacher = await _coach("Decline Dan")
    group = await world.lesson(teacher, levelSystem="utr", levelMin=6, levelMax=8, priceCents=4500, methods=["venmo"], capacity=8)
    session_id = await _session_id(group["offering"]["id"])
    payer = await world.player("Declined Dana")
    booking_id = await _ask(teacher, payer, session_id)
    card = await cards_svc.read_join_card(db.db, booking_id, "coach")
    async with tx() as t:
        await req_svc.decline_join_request(t, booking_id, card["version"])
    place = await cards_svc.read_wait_place(db.db, booking_id, "family")
    assert (place["state"], place["endReason"]) == ("ended", "declined")
    assert place["supersededBy"] is None


async def test_re_asked_request_links_the_new_one(database: db.Db) -> None:
    teacher = await _coach("Reask Ron")
    group = await world.lesson(teacher, levelSystem="utr", levelMin=6, levelMax=8, priceCents=4500, methods=["venmo"], capacity=8)
    session_id = await _session_id(group["offering"]["id"])
    payer = await world.player("Reask Rita")
    booking_id = await _ask(teacher, payer, session_id)
    player_id = await _self_player(payer)
    made = await world.booked(payer, session_id, method="venmo", requestPlayerIds=[player_id], supersedesRequestId=booking_id)
    new_id = made["booking"]["id"]
    assert new_id != booking_id
    place = await cards_svc.read_wait_place(db.db, booking_id, "family")
    assert (place["state"], place["endReason"]) == ("ended", "asked_again")
    assert place["supersededBy"] == new_id
