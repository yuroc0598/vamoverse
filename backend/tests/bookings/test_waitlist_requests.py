from __future__ import annotations

import asyncio
from typing import Any, Literal

import pytest

from app.core import db
from app.core.db import tx
from app.core.errors import AppError
from app.domains.bookings.service import lesson_availability as availability_svc
from app.domains.bookings.service import lesson_requests as lesson_svc
from app.domains.bookings.service import request_cards as cards_svc
from app.domains.bookings.service import request_offers as offers_svc
from app.domains.bookings.service import requests as req_svc
from app.domains.bookings.service import roster as roster_svc
from app.domains.bookings.service.allocation import promote_waitlist
from app.domains.bookings.service.allocation_holds import expire_holds
from app.domains.schedule.service.sessions import require_session
from tests import world


async def _coach(name: str = "Alex Rivera", stripe: str = "acct_test_w1") -> Any:
    teacher = await world.coach(name)
    await db.db.query(
        "UPDATE providers SET stripe_account_id = $2, charges_enabled = true, venmo_handle = 'coach', zelle_contact = 'coach@example.com' WHERE id = $1",
        [teacher["providerId"], stripe],
    )
    return teacher


async def _session_id(offering_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    return row["id"]


async def _level_class(teacher: Any, **changes: Any) -> Any:
    base = {"levelSystem": "utr", "levelMin": 6, "levelMax": 8, "priceCents": 4500, "methods": ["card", "venmo"], "capacity": 8}
    base.update(changes)
    return await world.lesson(teacher, **base)


async def _ask(teacher: Any, payer: Any, session_id: str, **wish: Any) -> str:
    made = await world.booked(payer, session_id, **({"method": "venmo"} | wish))
    return made["booking"]["id"]


async def _card(booking_id: str) -> Any:
    return await cards_svc.read_join_card(db.db, booking_id, "coach")


async def _accept(booking_id: str, version: str, allow: bool = False) -> Any:
    async with tx() as t:
        return await req_svc.accept_join_request(t, booking_id, version, allow)


async def test_accept_books_and_asks_to_pay(database: db.Db) -> None:
    teacher = await _coach()
    payer = await world.player()
    group = await _level_class(teacher)
    booking_id = await _ask(teacher, payer, await _session_id(group["offering"]["id"]))
    card = await _card(booking_id)
    assert card["state"] == "open"
    assert card["providerId"] == teacher["providerId"]
    assert card["acceptAllowed"] is True
    assert card["klass"]["priceCents"] == 4500
    assert card["allowed"] == ["accept", "add_to_waitlist", "decline"]
    done = await _accept(booking_id, card["version"])
    assert done["state"] == "accepted"
    [row] = await db.db.query("SELECT status, payment_status FROM bookings WHERE id = $1", [booking_id])
    assert row["status"] == "confirmed"
    assert row["payment_status"] == "due"


async def test_accept_full_class_confirms_then_goes_over_limit(database: db.Db) -> None:
    teacher = await _coach()
    group = await _level_class(teacher, capacity=1)
    session_id = await _session_id(group["offering"]["id"])
    first = await world.player("First Player")
    second = await world.player("Second Player")
    first_id = await _ask(teacher, first, session_id)
    second_id = await _ask(teacher, second, session_id)
    await _accept(first_id, (await _card(first_id))["version"])
    card = await _card(second_id)
    assert card["overLimitWouldMake"] == 2
    with pytest.raises(AppError) as refused:
        await _accept(second_id, card["version"])
    assert refused.value.reason == "class_full"
    assert refused.value.details["card"]["overLimitWouldMake"] == 2
    done = await _accept(second_id, card["version"], True)
    assert done["state"] == "accepted"
    [session] = await db.db.query("SELECT capacity FROM sessions WHERE id = $1", [session_id])
    assert session["capacity"] == 1
    [n] = await db.db.query("SELECT count(*)::int AS n FROM bookings WHERE session_id = $1 AND status = 'confirmed'", [session_id])
    assert n["n"] == 2


async def test_two_requests_cannot_take_the_last_spot(database: db.Db) -> None:
    teacher = await _coach()
    group = await _level_class(teacher, capacity=1)
    session_id = await _session_id(group["offering"]["id"])
    first_id = await _ask(teacher, await world.player("Race One"), session_id)
    second_id = await _ask(teacher, await world.player("Race Two"), session_id)
    first_card = await _card(first_id)
    second_card = await _card(second_id)
    first_run, second_run = await asyncio.gather(_accept(first_id, first_card["version"]), _accept(second_id, second_card["version"]), return_exceptions=True)
    wins = [r for r in (first_run, second_run) if not isinstance(r, Exception)]
    fails = [r for r in (first_run, second_run) if isinstance(r, AppError)]
    assert len(wins) == 1
    assert len(fails) == 1
    assert fails[0].reason in ("class_full", "players_changed")
    assert fails[0].details["card"]["state"] == "open"
    [n] = await db.db.query("SELECT count(*)::int AS n FROM bookings WHERE session_id = $1 AND status = 'confirmed'", [session_id])
    assert n["n"] == 1


async def test_accept_refused_after_price_change_until_reask(database: db.Db) -> None:
    teacher = await _coach()
    payer = await world.player()
    group = await _level_class(teacher)
    session_id = await _session_id(group["offering"]["id"])
    booking_id = await _ask(teacher, payer, session_id)
    await db.db.query("UPDATE sessions SET price_cents = 6500 WHERE id = $1", [session_id])
    card = await _card(booking_id)
    assert card["acceptAllowed"] is False
    assert card["changed"] == [{"field": "price", "old": 4500, "new": 6500}]
    assert card["changedNote"] == "It now costs $65, not $45."
    assert card["allowed"] == ["add_to_waitlist", "decline"]
    with pytest.raises(AppError) as refused:
        async with tx() as t:
            await req_svc.accept_join_request(t, booking_id, card["version"], False)
    assert refused.value.reason == "request_changed"
    async with tx() as t:
        waiting = await req_svc.waitlist_join_request(t, booking_id, card["version"])
    assert waiting["state"] == "waitlisted"
    assert waiting["position"] == 1
    [row] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [booking_id])
    assert row["status"] == "waitlisted"


async def test_changed_note_exact_copy(database: db.Db) -> None:
    teacher = await _coach()
    payer = await world.player()
    group = await _level_class(teacher)
    session_id = await _session_id(group["offering"]["id"])
    booking_id = await _ask(teacher, payer, session_id)
    await db.db.query("UPDATE sessions SET price_cents = 6500 WHERE id = $1", [session_id])
    card = await _card(booking_id)
    assert card["changedNote"] == "It now costs $65, not $45."


async def test_join_version_mismatch_names_each_change(database: db.Db) -> None:
    teacher = await _coach()
    payer = await world.player()
    group = await _level_class(teacher)
    session_id = await _session_id(group["offering"]["id"])
    [player] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [payer["userId"]])
    quote = await cards_svc.read_join_quote(db.db, session_id, player["id"])
    assert quote["priceCents"] == 4500
    assert quote["cancelWindowHours"] == 24
    session = await require_session(db.db, session_id)
    assert offers_svc.join_version_mismatch(session, quote["version"]) is None
    assert offers_svc.join_version_mismatch(session, None) is None
    await db.db.query("UPDATE sessions SET price_cents = 6500 WHERE id = $1", [session_id])
    assert offers_svc.join_version_mismatch(await require_session(db.db, session_id), quote["version"]) == "price_changed"
    await db.db.query(
        "UPDATE sessions SET price_cents = 4500, starts_at = starts_at + interval '1 day', ends_at = ends_at + interval '1 day' WHERE id = $1", [session_id]
    )
    assert offers_svc.join_version_mismatch(await require_session(db.db, session_id), quote["version"]) == "time_changed"
    await db.db.query("UPDATE offerings SET location_name = 'Other Courts' WHERE id = $1", [group["offering"]["id"]])
    session = await require_session(db.db, session_id)
    assert offers_svc.join_version_mismatch(session, quote["version"]) in ("place_changed", "time_changed")


async def test_decline_and_take_back_end_the_request(database: db.Db) -> None:
    teacher = await _coach()
    group = await _level_class(teacher)
    session_id = await _session_id(group["offering"]["id"])
    declined_id = await _ask(teacher, await world.player("Declined Dana"), session_id)
    async with tx() as t:
        declined = await req_svc.decline_join_request(t, declined_id, (await _card(declined_id))["version"])
    assert declined["state"] == "declined"
    taken_id = await _ask(teacher, await world.player("Taking Tom"), session_id)
    async with tx() as t:
        taken = await req_svc.take_back_request(t, taken_id, (await cards_svc.read_join_card(db.db, taken_id, "family"))["version"])
    assert taken["state"] == "withdrawn"
    [note] = await db.db.query(
        "SELECT title FROM notifications WHERE user_id = $1 AND kind = 'join.taken_back' ORDER BY created_at DESC LIMIT 1", [teacher["userId"]]
    )
    assert "took the request back" in note["title"]


async def test_leave_waitlist_checks_the_place_in_line(database: db.Db) -> None:
    teacher = await _coach()
    group = await world.lesson(teacher, capacity=1, priceCents=4000, methods=["venmo"])
    session_id = await _session_id(group["offering"]["id"])
    await world.booked(await world.player("Seat Sam"), session_id, method="venmo")
    front = await world.booked(await world.player("Front Fran"), session_id, method="venmo")
    back = await world.booked(await world.player("Back Bob"), session_id, method="venmo")
    back_place = await cards_svc.read_wait_place(db.db, back["booking"]["id"], "family")
    assert back_place["position"] == 2
    async with tx() as t:
        await req_svc.leave_waitlist(t, front["booking"]["id"], (await cards_svc.read_wait_place(db.db, front["booking"]["id"], "family"))["version"])
    with pytest.raises(AppError) as stale:
        async with tx() as t:
            await req_svc.leave_waitlist(t, back["booking"]["id"], back_place["version"])
    assert stale.value.reason == "position_changed"
    assert stale.value.details["place"]["position"] == 1
    fresh = await cards_svc.read_wait_place(db.db, back["booking"]["id"], "family")
    async with tx() as t:
        ended = await req_svc.leave_waitlist(t, back["booking"]["id"], fresh["version"])
    assert ended["state"] == "ended"
    assert ended["endReason"] == "left"


async def _offered(teacher: Any, payer: Any, session_id: str) -> str:
    made = await world.booked(payer, session_id, method="card")
    return made["booking"]["id"]


async def test_take_offer_books_once_and_repeats_act_once(database: db.Db) -> None:
    teacher = await _coach()
    group = await world.lesson(teacher, capacity=1, priceCents=4000, methods=["card", "venmo"])
    session_id = await _session_id(group["offering"]["id"])
    await world.booked(await world.player("Seat Sam"), session_id, method="venmo")
    booking_id = await _offered(teacher, await world.player("Offer Olive"), session_id)
    async with tx() as t:
        await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE session_id = $1 AND status = 'confirmed'", [session_id])
        await promote_waitlist(t, await require_session(t, session_id))
    place = await cards_svc.read_wait_place(db.db, booking_id, "family")
    assert place["state"] == "offered"
    assert place["allowed"] == ["take", "give_up"]
    taken = await offers_svc.take_offer_with_checkout(db.db, None, booking_id, place["version"], "venmo", True)
    assert taken["next"] == "confirmed"
    [row] = await db.db.query("SELECT status, payment_status FROM bookings WHERE id = $1", [booking_id])
    assert (row["status"], row["payment_status"]) == ("confirmed", "due")
    with pytest.raises(AppError) as again:
        await offers_svc.take_offer_with_checkout(db.db, None, booking_id, place["version"], "venmo")
    assert again.value.reason == "not_offered"
    [n] = await db.db.query("SELECT count(*)::int AS n FROM bookings WHERE session_id = $1 AND status = 'confirmed'", [session_id])
    assert n["n"] == 1


async def test_two_takes_cannot_take_the_last_spot(database: db.Db) -> None:
    teacher = await _coach()
    group = await world.lesson(teacher, capacity=1, priceCents=4000, methods=["card", "venmo"])
    session_id = await _session_id(group["offering"]["id"])
    await world.booked(await world.player("Seat Sam"), session_id, method="venmo")
    booking_id = await _offered(teacher, await world.player("Offer Olive"), session_id)
    async with tx() as t:
        await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE session_id = $1 AND status = 'confirmed'", [session_id])
        await promote_waitlist(t, await require_session(t, session_id))
    place = await cards_svc.read_wait_place(db.db, booking_id, "family")

    async def _take() -> Any:
        return await offers_svc.take_offer_with_checkout(db.db, None, booking_id, place["version"], "venmo", True)

    first, second = await asyncio.gather(_take(), _take(), return_exceptions=True)
    wins = [r for r in (first, second) if not isinstance(r, Exception)]
    fails = [r for r in (first, second) if isinstance(r, AppError)]
    assert len(wins) == 1
    assert len(fails) == 1
    assert fails[0].reason in ("not_offered", "version_changed")
    [n] = await db.db.query("SELECT count(*)::int AS n FROM bookings WHERE session_id = $1 AND status = 'confirmed'", [session_id])
    assert n["n"] == 1


async def test_expired_offer_while_paying_books_and_charges_nothing(database: db.Db) -> None:
    teacher = await _coach()
    group = await world.lesson(teacher, capacity=1, priceCents=4000, methods=["card", "venmo"])
    session_id = await _session_id(group["offering"]["id"])
    await world.booked(await world.player("Seat Sam"), session_id, method="venmo")
    first_id = await _offered(teacher, await world.player("First Fran"), session_id)
    second_id = await _offered(teacher, await world.player("Second Sam"), session_id)
    async with tx() as t:
        await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE session_id = $1 AND status = 'confirmed'", [session_id])
        await promote_waitlist(t, await require_session(t, session_id))
    place = await cards_svc.read_wait_place(db.db, first_id, "family")
    assert place["state"] == "offered"
    await db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '1 minute' WHERE id = $1", [first_id])
    with pytest.raises(AppError) as expired:
        await offers_svc.take_offer_with_checkout(db.db, None, first_id, place["version"], "venmo")
    assert expired.value.reason == "offer_expired"
    [row] = await db.db.query("SELECT status, payment_status FROM bookings WHERE id = $1", [first_id])
    assert row["status"] == "expired"
    assert row["payment_status"] != "paid"
    [pay] = await db.db.query("SELECT count(*)::int AS n FROM payments WHERE booking_id = $1 AND status = 'paid'", [first_id])
    assert pay["n"] == 0
    [second] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [second_id])
    assert second["status"] == "offered"


async def test_decline_offer_leaves_and_next_gets_it_once(database: db.Db) -> None:
    teacher = await _coach()
    group = await world.lesson(teacher, capacity=1, priceCents=4000, methods=["card", "venmo"])
    session_id = await _session_id(group["offering"]["id"])
    await world.booked(await world.player("Seat Sam"), session_id, method="venmo")
    first_id = await _offered(teacher, await world.player("First Fran"), session_id)
    second_id = await _offered(teacher, await world.player("Second Sam"), session_id)
    async with tx() as t:
        await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE session_id = $1 AND status = 'confirmed'", [session_id])
        await promote_waitlist(t, await require_session(t, session_id))
    place = await cards_svc.read_wait_place(db.db, first_id, "family")
    ended = await offers_svc.decline_offer_checked(db.db, first_id, place["version"])
    assert ended["state"] == "ended"
    [first] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [first_id])
    assert first["status"] == "withdrawn"
    [second] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [second_id])
    assert second["status"] == "offered"
    [n] = await db.db.query("SELECT count(*)::int AS n FROM bookings WHERE session_id = $1 AND status = 'offered'", [session_id])
    assert n["n"] == 1


async def test_expire_sweep_offers_the_next_one(database: db.Db) -> None:
    teacher = await _coach()
    group = await world.lesson(teacher, capacity=1, priceCents=4000, methods=["card", "venmo"])
    session_id = await _session_id(group["offering"]["id"])
    await world.booked(await world.player("Seat Sam"), session_id, method="venmo")
    first_id = await _offered(teacher, await world.player("First Fran"), session_id)
    second_id = await _offered(teacher, await world.player("Second Sam"), session_id)
    async with tx() as t:
        await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE session_id = $1 AND status = 'confirmed'", [session_id])
        await promote_waitlist(t, await require_session(t, session_id))
    await db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '1 minute' WHERE id = $1", [first_id])
    assert await expire_holds(db.db) >= 1
    [first] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [first_id])
    assert first["status"] == "expired"
    [second] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [second_id])
    assert second["status"] == "offered"


async def test_no_new_offers_after_the_start(database: db.Db) -> None:
    teacher = await _coach()
    group = await world.lesson(teacher, capacity=1, priceCents=4000, methods=["card", "venmo"])
    session_id = await _session_id(group["offering"]["id"])
    await world.booked(await world.player("Seat Sam"), session_id, method="venmo")
    booking_id = await _offered(teacher, await world.player("Late Lou"), session_id)
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '1 hour', ends_at = now() + interval '1 hour' WHERE id = $1", [session_id])
    async with tx() as t:
        await promote_waitlist(t, await require_session(t, session_id))
    [row] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [booking_id])
    assert row["status"] == "waitlisted"
    place = await cards_svc.read_wait_place(db.db, booking_id, "family")
    assert place["state"] == "ended"
    assert place["endReason"] == "started"


async def test_admit_goes_over_the_limit_and_keeps_offers(database: db.Db) -> None:
    teacher = await _coach()
    assert teacher["providerId"] is not None
    group = await world.lesson(teacher, capacity=1, priceCents=4000, methods=["card", "venmo"])
    session_id = await _session_id(group["offering"]["id"])
    await world.booked(await world.player("Seat Sam"), session_id, method="venmo")
    kate_id = await _offered(teacher, await world.player("Kate Kim"), session_id)
    maya = await world.booked(await world.player("Maya Chen"), session_id, method="venmo")
    maya_id = maya["booking"]["id"]
    from app.domains.bookings.service import coach as coach_svc

    rows = await roster_svc.list_roster(db.db, teacher["providerId"], session_id)
    kate_row = next(r for r in rows if r["bookingId"] == kate_id)
    assert kate_row["state"] == "waiting"
    assert kate_row["position"] == 1
    maya_row = next(r for r in rows if r["bookingId"] == maya_id)
    assert maya_row["admitPreview"] == {"wouldMake": 2, "priceCents": 4000}
    with pytest.raises(AppError) as full:
        await coach_svc.admit_booking_strict(teacher["providerId"], maya_id, maya_row["version"], False)
    assert full.value.reason == "class_full"
    assert full.value.details["wouldMake"] == 2
    await coach_svc.admit_booking_strict(teacher["providerId"], maya_id, maya_row["version"], True)
    [session] = await db.db.query("SELECT capacity FROM sessions WHERE id = $1", [session_id])
    assert session["capacity"] == 1
    [kate] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [kate_id])
    assert kate["status"] == "waitlisted"
    [maya_row2] = await db.db.query("SELECT status, payment_status FROM bookings WHERE id = $1", [maya_id])
    assert maya_row2["status"] == "confirmed"
    assert maya_row2["payment_status"] == "due"
    with pytest.raises(AppError) as stale:
        await coach_svc.admit_booking_strict(teacher["providerId"], kate_id, maya_row["version"], True)
    assert stale.value.reason == "players_changed"


async def test_limit_save_offers_in_order_and_has_a_floor(database: db.Db) -> None:
    teacher = await _coach()
    group = await world.lesson(teacher, capacity=8, priceCents=4000, methods=["card", "venmo"])
    session_id = await _session_id(group["offering"]["id"])
    for index in range(8):
        await world.booked(await world.player(f"Seat Player {index}"), session_id, method="venmo")
    kate = await world.booked(await world.player("Kate Kim"), session_id, method="card")
    maya = await world.booked(await world.player("Maya Chen"), session_id, method="card")
    assert kate["booking"]["status"] == "waitlisted"
    assert maya["booking"]["status"] == "waitlisted"
    session = await require_session(db.db, session_id)
    version = cards_svc.mint_roster_version(session_id, 8, session["capacity"])
    async with tx() as t:
        saved = await offers_svc.apply_limit_with_waitlist(t, session_id, 10, version)
    assert saved["capacity"] == 10
    assert saved["offeredCount"] == 2
    assert saved["offeredTo"] == ["Kate", "Maya"]
    assert saved["message"] == "Saved. The 2 open spots are offered to the waitlist first."
    [kate_row] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [kate["booking"]["id"]])
    [maya_row] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [maya["booking"]["id"]])
    assert (kate_row["status"], maya_row["status"]) == ("offered", "offered")
    fresh = await require_session(db.db, session_id)
    low_version = cards_svc.mint_roster_version(session_id, 10, fresh["capacity"])
    with pytest.raises(AppError) as low:
        async with tx() as t:
            await offers_svc.apply_limit_with_waitlist(t, session_id, 9, low_version)
    assert low.value.reason == "limit_too_low"
    assert low.value.details["lowestThatWorks"] == 10


async def test_roster_shows_waitlist_offer_and_paid_states(database: db.Db) -> None:
    teacher = await _coach()
    assert teacher["providerId"] is not None
    group = await world.lesson(teacher, capacity=1, priceCents=4000, methods=["card", "venmo"])
    session_id = await _session_id(group["offering"]["id"])
    await world.booked(await world.player("Seat Sam"), session_id, method="venmo")
    kate_id = await _offered(teacher, await world.player("Kate Kim"), session_id)
    async with tx() as t:
        await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE session_id = $1 AND status = 'confirmed'", [session_id])
        await promote_waitlist(t, await require_session(t, session_id))
    rows = await roster_svc.list_roster(db.db, teacher["providerId"], session_id)
    kate_row = next(r for r in rows if r["bookingId"] == kate_id)
    assert kate_row["state"] == "offered"
    assert kate_row["heldUntil"] is not None
    assert kate_row["position"] is None
    assert kate_row["version"]
    assert kate_row["admitPreview"] is None


async def test_remove_from_waitlist_tells_and_frees_offered_spots(database: db.Db) -> None:
    teacher = await _coach()
    group = await world.lesson(teacher, capacity=1, priceCents=4000, methods=["card", "venmo"])
    session_id = await _session_id(group["offering"]["id"])
    await world.booked(await world.player("Seat Sam"), session_id, method="venmo")
    gone = await world.booked(await world.player("Gone Gail"), session_id, method="venmo")
    gone_place = await cards_svc.read_wait_place(db.db, gone["booking"]["id"], "coach")
    ended = await offers_svc.remove_from_waitlist_checked(db.db, gone["booking"]["id"], gone_place["version"])
    assert ended["state"] == "ended"
    assert ended["endReason"] == "removed"


async def test_invite_supersedes_the_open_request(database: db.Db) -> None:
    teacher = await _coach()
    assert teacher["providerId"] is not None
    payer = await world.player()
    group = await _level_class(teacher)
    session_id = await _session_id(group["offering"]["id"])
    booking_id = await _ask(teacher, payer, session_id)
    [player] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [payer["userId"]])
    from app.domains.bookings.coach_schemas import InvitePlayer
    from app.domains.bookings.service import coach_sessions as coach_sessions_svc

    placed = await coach_sessions_svc.invite_to_session(db.db, teacher["providerId"], session_id, InvitePlayer(player_id=player["id"]))
    assert placed["status"] == "invited"
    card = await _card(booking_id)
    assert card["state"] == "superseded"
    assert card["endReason"] == "invite_sent"


async def _lesson_coach() -> Any:
    teacher = await _coach()
    assert teacher["providerId"] is not None
    await db.db.query(
        "UPDATE providers SET private_minutes = 60, rate_private_cents = 9000, hitting_minutes = 90, rate_hitting_cents = 6000 WHERE id = $1",
        [teacher["providerId"]],
    )
    return teacher


async def _player_id(payer: Any) -> str:
    [row] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [payer["userId"]])
    return row["id"]


async def test_lesson_availability_lists_players_and_asks(database: db.Db) -> None:
    teacher = await _lesson_coach()
    assert teacher["providerId"] is not None
    payer = await world.player()
    availability = await availability_svc.read_availability(db.db, payer, teacher["providerId"], None)
    assert availability["hasOpenTimes"] is False
    assert availability["players"]
    my_id = await _player_id(payer)
    mine = next(p for p in availability["players"] if p["playerId"] == my_id)
    assert mine["junior"] is False
    assert mine["lengthMinutes"] == 60
    assert mine["priceCents"] == 9000
    assert mine["alreadyAsked"] is False
    card = await lesson_svc.create_request(db.db, payer, teacher["providerId"], mine["playerId"], "private", availability["version"])
    assert card["state"] == "open"
    assert card["allowed"] == ["take_back"]
    again = await availability_svc.read_availability(db.db, payer, teacher["providerId"], None)
    mine_again = next(p for p in again["players"] if p["playerId"] == mine["playerId"])
    assert mine_again["alreadyAsked"] is True
    assert mine_again["requestId"] == card["requestId"]
    with pytest.raises(AppError) as twice:
        await lesson_svc.create_request(db.db, payer, teacher["providerId"], mine["playerId"], "private", None)
    assert twice.value.reason == "already_open"


async def test_lesson_request_refused_while_times_are_open(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    teacher = await _lesson_coach()
    assert teacher["providerId"] is not None
    payer = await world.player()

    async def _open(*args: Any, **kwargs: Any) -> bool:
        return True

    monkeypatch.setattr(availability_svc, "has_open_times", _open)
    with pytest.raises(AppError) as refused:
        await lesson_svc.create_request(db.db, payer, teacher["providerId"], await _player_id(payer), "private", None)
    assert refused.value.reason == "has_open_times"
    assert refused.value.details["availability"]["hasOpenTimes"] is True


async def test_lesson_waitlist_keeps_its_order(database: db.Db) -> None:
    teacher = await _lesson_coach()
    assert teacher["providerId"] is not None
    noah_parent = await world.player("Dave Kim")
    noah = await world.junior(noah_parent, "Noah Kim", 2015)
    maya = await world.player("Maya Chen")
    noah_card = await lesson_svc.create_request(db.db, noah_parent, teacher["providerId"], noah["id"], "private", None)
    maya_card = await lesson_svc.create_request(db.db, maya, teacher["providerId"], await _player_id(maya), "private", None)
    first = await lesson_svc.add_to_waitlist(db.db, noah_card["requestId"], noah_card["version"])
    assert first["position"] == 1
    second = await lesson_svc.add_to_waitlist(db.db, maya_card["requestId"], maya_card["version"])
    assert second["position"] == 2
    waiting = await lesson_svc.waiting_for_coach(db.db, teacher["providerId"])
    assert [w["name"] for w in waiting] == ["Noah Kim", "Maya Chen"]
    assert [w["position"] for w in waiting] == [1, 2]
    assert waiting[0]["sub"] != ""
    removed = await lesson_svc.remove_from_waitlist(db.db, noah_card["requestId"], first["version"])
    assert removed["state"] == "removed"
    async with tx() as t:
        with pytest.raises(AppError) as mismatch:
            await lesson_svc.link_invite(t, noah_card["requestId"], "bkg_placeholder")
        assert mismatch.value.details and mismatch.value.details.get("reason") == "lesson_request_mismatch"
    waiting = await lesson_svc.waiting_for_coach(db.db, teacher["providerId"])
    assert [w["name"] for w in waiting] == ["Maya Chen"]
    assert waiting[0]["position"] == 1
    taken = await lesson_svc.take_back_request(db.db, maya_card["requestId"], second["version"])
    assert taken["state"] == "withdrawn"
    fresh = await lesson_svc.create_request(db.db, maya, teacher["providerId"], await _player_id(maya), "private", None)
    assert fresh["state"] == "open"


async def test_lesson_request_answered_by_a_booking(database: db.Db) -> None:
    teacher = await _lesson_coach()
    assert teacher["providerId"] is not None
    payer = await world.player()
    card = await lesson_svc.create_request(db.db, payer, teacher["providerId"], await _player_id(payer), "private", None)
    solo = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["venmo"])
    await world.booked(payer, await _session_id(solo["offering"]["id"]), method="venmo")
    done = await lesson_svc.read_lesson_card(db.db, card["requestId"], "family")
    assert done["state"] == "answered"
    assert done["answeredBy"] == "booking"
    assert done["answeredBooking"] is not None
    assert done["allowed"] == []


async def test_lesson_decline_and_stale_versions(database: db.Db) -> None:
    teacher = await _lesson_coach()
    assert teacher["providerId"] is not None
    payer = await world.player()
    card = await lesson_svc.create_request(db.db, payer, teacher["providerId"], await _player_id(payer), "private", None)
    declined = await lesson_svc.decline_request(db.db, card["requestId"], card["version"])
    assert declined["state"] == "declined"
    with pytest.raises(AppError) as again:
        await lesson_svc.decline_request(db.db, card["requestId"], card["version"])
    assert again.value.reason == "already_answered"


async def test_block_ends_everything_open(database: db.Db) -> None:
    blocks = pytest.importorskip("app.domains.bookings.service.blocks")
    teacher = await _coach()
    assert teacher["providerId"] is not None
    [provider_user] = await db.db.query("SELECT user_id FROM providers WHERE id = $1", [teacher["providerId"]])
    group = await _level_class(teacher, capacity=1)
    session_id = await _session_id(group["offering"]["id"])
    payer = await world.player()
    request_id = await _ask(teacher, payer, session_id)
    await db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [teacher["providerId"], payer["userId"]])
    async with tx() as t:
        closed = await blocks.end_everything_between(t, provider_user["user_id"], payer["userId"])
    assert closed["closed"]["bookings"] >= 1
    [row] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [request_id])
    assert row["status"] == "declined"
    card = await _card(request_id)
    assert card["endReason"] == "blocked"


async def test_pick_time_checks(database: db.Db) -> None:
    teacher = await _coach()
    assert teacher["providerId"] is not None
    from datetime import datetime, timedelta

    past_start = datetime(2000, 1, 1, 10, 0, 0)
    with pytest.raises(AppError) as passed:
        async with tx() as t:
            await offers_svc.validate_pick_time(t, teacher["providerId"], past_start, past_start + timedelta(hours=1), False)
    assert passed.value.details["reason"] == "time_passed"
    solo = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["venmo"])
    session = await require_session(db.db, await _session_id(solo["offering"]["id"]))
    from app.domains.bookings.service.records import as_dt

    start = as_dt(session["startsAt"])
    with pytest.raises(AppError) as midnight:
        async with tx() as t:
            await offers_svc.validate_pick_time(t, teacher["providerId"], start, start + timedelta(hours=25), False)
    assert midnight.value.details["reason"] == "ends_after_midnight"
    await world.booked(await world.player("Busy Bea"), session["id"], method="venmo")
    with pytest.raises(AppError) as busy:
        async with tx() as t:
            await offers_svc.validate_pick_time(t, teacher["providerId"], start, start + timedelta(minutes=30), False)
    assert busy.value.reason == "clash"
    async with tx() as t:
        await offers_svc.validate_pick_time(t, teacher["providerId"], start, start + timedelta(minutes=30), True)


async def test_find_line_state(database: db.Db) -> None:
    teacher = await _coach()
    group = await world.lesson(teacher, capacity=1, priceCents=4000, methods=["card", "venmo"])
    session_id = await _session_id(group["offering"]["id"])
    seat = await world.player("Seat Sam")
    waiter = await world.player("Wait Wendy")
    await world.booked(seat, session_id, method="venmo")
    made = await world.booked(waiter, session_id, method="card")
    [seat_player] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [seat["userId"]])
    [wait_player] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [waiter["userId"]])
    assert (await offers_svc.find_line_state(db.db, session_id, seat_player["id"]))["state"] == "booked"
    waiting = await offers_svc.find_line_state(db.db, session_id, wait_player["id"])
    assert waiting["state"] == "waiting"
    assert waiting["position"] == 1
    assert made["booking"]["status"] == "waitlisted"
    stranger = await world.player("Stranger Sue")
    [stranger_player] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [stranger["userId"]])
    assert (await offers_svc.find_line_state(db.db, session_id, stranger_player["id"]))["state"] == "open"


async def test_versioned_limit_save_through_session_edit(database: db.Db) -> None:
    from app.domains.schedule.schemas import UpdateSession
    from app.domains.schedule.service import session_edit as session_edit_svc

    teacher = await _coach()
    assert teacher["providerId"] is not None
    group = await world.lesson(teacher, capacity=8, priceCents=4000, methods=["card", "venmo"])
    session_id = await _session_id(group["offering"]["id"])
    for index in range(8):
        await world.booked(await world.player(f"Limit Seat {index}"), session_id, method="venmo")
    await world.booked(await world.player("Kate Limit"), session_id, method="card")
    await world.booked(await world.player("Maya Limit"), session_id, method="card")
    rows = await roster_svc.list_roster(db.db, teacher["providerId"], session_id)
    version = next(r for r in rows if r["state"] == "waiting")["version"]
    saved = await session_edit_svc.update_session_flow(teacher["providerId"], session_id, UpdateSession(capacity=10, version=version))
    assert saved["limitSave"]["offeredCount"] == 2
    assert saved["limitSave"]["offeredTo"] == ["Kate", "Maya"]
    assert saved["session"]["capacity"] == 10
    rows = await roster_svc.list_roster(db.db, teacher["providerId"], session_id)
    low_version = rows[0]["version"]
    with pytest.raises(AppError) as low:
        await session_edit_svc.update_session_flow(teacher["providerId"], session_id, UpdateSession(capacity=9, version=low_version))
    assert low.value.reason == "limit_too_low"
    unversioned = await session_edit_svc.update_session_flow(teacher["providerId"], session_id, UpdateSession(capacity=11))
    assert unversioned["session"]["capacity"] == 11
    assert "limitSave" not in unversioned


async def test_pick_time_links_lesson_request(database: db.Db) -> None:
    from app.domains.schedule.schemas import NewOffering
    from app.domains.schedule.service.offering_create import create_offering_flow

    teacher = await _lesson_coach()
    assert teacher["providerId"] is not None
    payer = await world.player()
    player_id = await _player_id(payer)
    prior = await world.lesson(teacher, priceCents=0)
    await world.booked(payer, await _session_id(prior["offering"]["id"]))
    card = await lesson_svc.create_request(db.db, payer, teacher["providerId"], player_id, "private", None)
    made = await create_offering_flow(
        db.db,
        teacher["providerId"],
        teacher["userId"],
        NewOffering.model_validate(
            {
                "kind": "private",
                "title": "Private lesson",
                "capacity": 1,
                "priceCents": 9000,
                "methods": ["card", "venmo"],
                "startDate": world.in_days(3),
                "startTime": "15:00",
                "durationMinutes": 60,
                "for_player_id": player_id,
                "lesson_request_id": card["requestId"],
            }
        ),
    )
    assert made["booking"] is not None
    done = await lesson_svc.read_lesson_card(db.db, card["requestId"], "coach")
    assert done["state"] == "invited"
    assert done["invite"] is not None
    assert done["invite"]["bookingId"] == made["booking"]["id"]
    assert done["allowed"] == []


async def test_supersede_class_request_on_invite(database: db.Db) -> None:
    teacher = await _coach()
    group = await _level_class(teacher)
    session_id = await _session_id(group["offering"]["id"])
    payer = await world.player("Supersede Sam")
    booking_id = await _ask(teacher, payer, session_id)
    [player] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [payer["userId"]])
    async with tx() as t:
        assert await offers_svc.supersede_class_request_on_invite(t, session_id, player["id"]) == booking_id
    card = await _card(booking_id)
    assert card["state"] == "superseded"
    assert card["endReason"] == "invite_sent"
    async with tx() as t:
        assert await offers_svc.supersede_class_request_on_invite(t, session_id, player["id"]) is None
        assert await offers_svc.supersede_class_request_on_invite(t, session_id, None) is None


async def test_answer_lesson_request_on_invite(database: db.Db) -> None:
    teacher = await _lesson_coach()
    assert teacher["providerId"] is not None
    payer = await world.player()
    player_id = await _player_id(payer)
    card = await lesson_svc.create_request(db.db, payer, teacher["providerId"], player_id, "private", None)
    group = await world.lesson(teacher, priceCents=0)
    made = await world.booked(payer, await _session_id(group["offering"]["id"]))
    async with tx() as t:
        assert await lesson_svc.answer_on_invite(t, teacher["providerId"], player_id, made["booking"]["id"]) == card["requestId"]
    [row] = await db.db.query('SELECT status, invite_booking_id AS "inviteBookingId" FROM lesson_requests WHERE id = $1', [card["requestId"]])
    assert (row["status"], row["inviteBookingId"]) == ("invited", made["booking"]["id"])
    async with tx() as t:
        assert await lesson_svc.answer_on_invite(t, teacher["providerId"], player_id, made["booking"]["id"]) is None


async def test_reask_on_ended_request_carries_fresh_quote(database: db.Db) -> None:
    teacher = await _coach()
    group = await _level_class(teacher)
    session_id = await _session_id(group["offering"]["id"])
    payer = await world.player("Reask Ruth")
    old_id = await _ask(teacher, payer, session_id)
    async with tx() as t:
        await offers_svc.supersede_request_for_reask(t, old_id, payer["userId"])
    async with tx() as t:
        with pytest.raises(AppError) as ended:
            await offers_svc.supersede_request_for_reask(t, old_id, payer["userId"])
    assert ended.value.reason == "request_ended"
    assert ended.value.details["quote"]["sessionId"] == session_id
    other_id = await _ask(teacher, await world.player("Reask Ron"), session_id)
    async with tx() as t:
        with pytest.raises(AppError) as mismatch:
            await offers_svc.link_reask(t, other_id, old_id)
    assert mismatch.value.reason == "request_ended"
    assert mismatch.value.details["quote"]["sessionId"] == session_id


async def test_reask_supersedes_before_the_new_request(database: db.Db) -> None:
    teacher = await _coach()
    group = await _level_class(teacher)
    session_id = await _session_id(group["offering"]["id"])
    payer = await world.player("Reask Rita")
    old_id = await _ask(teacher, payer, session_id)
    async with tx() as t:
        await offers_svc.supersede_request_for_reask(t, old_id, payer["userId"])
    new_id = await _ask(teacher, payer, session_id)
    async with tx() as t:
        await offers_svc.link_reask(t, new_id, old_id)
    old_card = await cards_svc.read_join_card(db.db, old_id, "coach")
    assert old_card["state"] == "superseded"
    assert old_card["endReason"] == "changed"
    assert old_card["supersededBy"] == new_id
    [link] = await db.db.query("SELECT request_supersedes_id FROM bookings WHERE id = $1", [new_id])
    assert link["request_supersedes_id"] == old_id


async def test_close_lesson_request_as_taken_back(database: db.Db) -> None:
    teacher = await _lesson_coach()
    assert teacher["providerId"] is not None
    payer = await world.player()
    player_id = await _player_id(payer)
    card = await lesson_svc.create_request(db.db, payer, teacher["providerId"], player_id, "private", None)
    async with tx() as t:
        assert await lesson_svc.close_lesson_request_as_taken_back(t, card["requestId"]) is True
    done = await lesson_svc.read_lesson_card(db.db, card["requestId"], "coach")
    assert done["state"] == "withdrawn"
    assert done["endReason"] == "taken_back"
    async with tx() as t:
        assert await lesson_svc.close_lesson_request_as_taken_back(t, card["requestId"]) is False


async def test_offer_money_quote(database: db.Db) -> None:
    teacher = await _coach()
    group = await world.lesson(teacher, capacity=1, priceCents=4000, methods=["card", "venmo"])
    session_id = await _session_id(group["offering"]["id"])
    await world.booked(await world.player("Seat Sam"), session_id, method="venmo")
    booking_id = await _offered(teacher, await world.player("Offer Olive"), session_id)
    async with tx() as t:
        await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE session_id = $1 AND status = 'confirmed'", [session_id])
        await promote_waitlist(t, await require_session(t, session_id))
    [booking] = await db.db.query("SELECT provider_id, booked_by_user_id FROM bookings WHERE id = $1", [booking_id])
    from app.domains.payments.service.core import create_checkout_payment

    async with tx() as t:
        payment_id = await create_checkout_payment(
            t,
            {
                "providerId": booking["provider_id"],
                "payerUserId": booking["booked_by_user_id"],
                "purpose": "booking",
                "amountCents": 4000,
                "bookingId": booking_id,
            },
        )
    quote = await offers_svc.offer_money_quote(db.db, payment_id)
    assert quote is not None
    assert quote["totalCents"] > 4000
    assert quote["deadlineMs"] is not None
    await db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '1 minute' WHERE id = $1", [booking_id])
    assert await offers_svc.offer_money_quote(db.db, payment_id) is None


async def test_offer_syncs_current_price(database: db.Db) -> None:
    teacher = await _coach()
    group = await world.lesson(teacher, capacity=1, priceCents=4500, methods=["card", "venmo"])
    session_id = await _session_id(group["offering"]["id"])
    await world.booked(await world.player("Seat Sam"), session_id, method="venmo")
    booking_id = await _offered(teacher, await world.player("Offer Olive"), session_id)
    await db.db.query("UPDATE sessions SET price_cents = 6500 WHERE id = $1", [session_id])
    async with tx() as t:
        await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE session_id = $1 AND status = 'confirmed'", [session_id])
        await promote_waitlist(t, await require_session(t, session_id))
    place = await cards_svc.read_wait_place(db.db, booking_id, "family")
    assert place["state"] == "offered"
    assert place["priceCents"] == 6500
    [row] = await db.db.query("SELECT price_cents FROM bookings WHERE id = $1", [booking_id])
    assert row["price_cents"] == 6500


async def test_admit_syncs_current_price_and_terms(database: db.Db) -> None:
    from app.domains.bookings.service import coach as coach_svc

    teacher = await _coach()
    assert teacher["providerId"] is not None
    group = await world.lesson(teacher, capacity=1, priceCents=4500, methods=["card", "venmo"])
    session_id = await _session_id(group["offering"]["id"])
    await world.booked(await world.player("Seat Sam"), session_id, method="venmo")
    wanda = await world.booked(await world.player("Wait Wanda"), session_id, method="venmo")
    booking_id = wanda["booking"]["id"]
    await db.db.query("UPDATE sessions SET price_cents = 6500 WHERE id = $1", [session_id])
    await db.db.query("UPDATE providers SET cancel_window_hours = 12 WHERE id = $1", [teacher["providerId"]])
    rows = await roster_svc.list_roster(db.db, teacher["providerId"], session_id)
    waiting = next(r for r in rows if r["bookingId"] == booking_id)
    assert waiting["admitPreview"] == {"wouldMake": 2, "priceCents": 6500}
    await coach_svc.admit_booking_strict(teacher["providerId"], booking_id, waiting["version"], True)
    [row] = await db.db.query("SELECT status, price_cents, cancel_window_hours FROM bookings WHERE id = $1", [booking_id])
    assert row["status"] == "confirmed"
    assert row["price_cents"] == 6500
    assert row["cancel_window_hours"] == 12


async def test_booking_detail_embeds_cards(database: db.Db) -> None:
    from app.domains.bookings.service import queries as booking_queries_svc

    teacher = await _coach()
    group = await _level_class(teacher)
    session_id = await _session_id(group["offering"]["id"])
    asker = await world.player("Embed Emma")
    asked_id = await _ask(teacher, asker, session_id)
    detail = await booking_queries_svc.get_booking_detail(db.db, asker, asked_id)
    assert detail["joinCard"] is not None and detail["joinCard"]["state"] == "open"
    assert detail["waitPlace"] is None
    card = await cards_svc.read_join_card(db.db, asked_id, "coach")
    async with tx() as t:
        await req_svc.waitlist_join_request(t, asked_id, card["version"])
    detail = await booking_queries_svc.get_booking_detail(db.db, asker, asked_id)
    assert detail["waitPlace"] is not None and detail["waitPlace"]["state"] == "waiting"
    assert detail["joinCard"] is not None and detail["joinCard"]["state"] == "waitlisted"
    payer2 = await world.player("Embed Ed")
    asked2 = await _ask(teacher, payer2, session_id)
    card2 = await cards_svc.read_join_card(db.db, asked2, "coach")
    async with tx() as t:
        await req_svc.accept_join_request(t, asked2, card2["version"], False)
    detail2 = await booking_queries_svc.get_booking_detail(db.db, payer2, asked2)
    assert detail2["joinCard"] is not None and detail2["joinCard"]["state"] == "accepted"
    assert detail2["waitPlace"] is None
    plain_teacher = await _coach("Plain Paul", "acct_test_w1_plain")
    plain = await world.lesson(plain_teacher, capacity=8, priceCents=4000, methods=["card", "venmo"])
    direct_payer = await world.player("Embed Dan")
    direct_id = (await world.booked(direct_payer, await _session_id(plain["offering"]["id"]), method="venmo"))["booking"]["id"]
    detail3 = await booking_queries_svc.get_booking_detail(db.db, direct_payer, direct_id)
    assert detail3["joinCard"] is None and detail3["waitPlace"] is None


async def test_withdrawn_superseded_hidden_everywhere(database: db.Db) -> None:
    from app.domains.bookings.repo import commands as commands_repo
    from app.domains.bookings.repo import invite_texts as invite_texts_repo
    from app.domains.bookings.repo import placing as placing_repo
    from app.domains.bookings.repo import queries as queries_repo
    from app.domains.bookings.repo.book_time import GONE as BOOK_GONE
    from app.domains.chat.repo import starting as starting_repo
    from app.domains.coaches.repo import setup as setup_repo
    from app.domains.schedule.repo import overlap as overlap_repo
    from app.domains.schedule.repo import sessions as sessions_repo
    from app.domains.schedule.repo import start_times as start_times_repo
    from app.domains.schedule.repo import virtual as virtual_repo
    from app.domains.students.repo import students as students_repo

    teacher = await _coach()
    assert teacher["providerId"] is not None
    provider_id = teacher["providerId"]
    group = await _level_class(teacher)
    session_id = await _session_id(group["offering"]["id"])
    offering_id = group["offering"]["id"]
    live_payer = await world.player("List Live")
    out_payer = await world.player("List Out")
    gone_payer = await world.player("List Gone")
    cut_payer = await world.player("List Cut")
    live_id = (await world.booked(live_payer, session_id, method="venmo"))["booking"]["id"]
    out_id = await _ask(teacher, out_payer, session_id)
    gone_id = await _ask(teacher, gone_payer, session_id)
    cut_id = await _ask(teacher, cut_payer, session_id)
    out_card = await cards_svc.read_join_card(db.db, out_id, "family")
    async with tx() as t:
        await req_svc.take_back_request(t, out_id, out_card["version"])
    async with tx() as t:
        await offers_svc.supersede_request_for_reask(t, gone_id, gone_payer["userId"])
    await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE id = $1", [cut_id])
    live_player = await _player_id(live_payer)
    out_player = await _player_id(out_payer)
    gone_player = await _player_id(gone_payer)
    gone = {out_id, gone_id}
    live_card = await _card(live_id)
    await _accept(live_id, live_card["version"])
    assert (await db.db.query(f"SELECT 1 WHERE {students_repo.booked('$1', '$2')}", [provider_id, out_player])) == []
    assert (await db.db.query(f"SELECT 1 WHERE {students_repo.booked('$1', '$2')}", [provider_id, gone_player])) == []
    assert len(await db.db.query(f"SELECT 1 WHERE {students_repo.booked('$1', '$2')}", [provider_id, live_player])) == 1
    kinds = await db.db.query(students_repo.CLIENT_KINDS_SQL, [provider_id, [live_player, out_player, gone_player]])
    assert {r["playerId"] for r in kinds} == {live_player}
    assert await db.db.query(commands_repo.EXISTING_SEAT, [session_id, out_player]) == []
    assert await db.db.query(commands_repo.EXISTING_SEAT, [session_id, gone_player]) == []
    assert len(await db.db.query(commands_repo.EXISTING_SEAT, [session_id, live_player])) == 1
    roster_ids = {r["bookingId"] for r in await db.db.query(queries_repo.ROSTER, [session_id, provider_id])}
    assert live_id in roster_ids and not (gone & roster_ids)
    solo_ids = {r["bookingId"] for r in await db.db.query(sessions_repo.SOLO_PARTS_SQL, [[session_id]])}
    assert solo_ids == {live_id}
    overlap_ids = {r["id"] for r in await db.db.query(f"SELECT id FROM bookings WHERE session_id = $1 AND status NOT IN {overlap_repo.GONE_SQL}", [session_id])}
    assert live_id in overlap_ids and not (gone & overlap_ids)
    book_ids = {r["id"] for r in await db.db.query(f"SELECT id FROM bookings WHERE session_id = $1 AND status NOT IN {BOOK_GONE}", [session_id])}
    assert live_id in book_ids and not (gone & book_ids)
    chosen_ids = {
        r["id"] for r in await db.db.query(f"SELECT id FROM bookings b WHERE b.session_id = $1 AND {invite_texts_repo.CHOSEN_STATUSES}", [session_id])
    }
    assert cut_id in chosen_ids and not (gone & chosen_ids)
    first = await db.db.query(starting_repo.FALLBACK_BOOKING, [offering_id, provider_id])
    assert [r["playerId"] for r in first] == [live_player]
    second_teacher = await _coach("List Coach", "acct_test_w1_list")
    assert second_teacher["providerId"] is not None
    provider2 = second_teacher["providerId"]
    group2 = await _level_class(second_teacher)
    session2 = await _session_id(group2["offering"]["id"])
    offering2 = group2["offering"]["id"]
    await db.db.query("UPDATE offerings SET booked_from_availability = true WHERE id = ANY($1)", [[offering_id, offering2]])
    lone_payer = await world.player("List Lone")
    lone_id = await _ask(second_teacher, lone_payer, session2)
    lone_card = await cards_svc.read_join_card(db.db, lone_id, "family")
    async with tx() as t:
        await req_svc.take_back_request(t, lone_id, lone_card["version"])
    assert await db.db.query(starting_repo.FALLBACK_BOOKING, [offering2, provider2]) == []
    await db.db.query("UPDATE sessions SET starts_at = starts_at + interval '2 days', ends_at = ends_at + interval '2 days' WHERE id = $1", [session2])
    [span1] = await db.db.query("SELECT starts_at, ends_at FROM sessions WHERE id = $1", [session_id])
    [span2] = await db.db.query("SELECT starts_at, ends_at FROM sessions WHERE id = $1", [session2])
    busy = await db.db.query(start_times_repo.BUSY_SQL, [provider_id, span1["starts_at"], span1["ends_at"], True])
    assert span1["starts_at"] in [b["startsAt"] for b in busy]
    busy2 = await db.db.query(start_times_repo.BUSY_SQL, [provider2, span2["starts_at"], span2["ends_at"], True])
    assert span2["starts_at"] not in [b["startsAt"] for b in busy2]
    assert await db.db.query(virtual_repo.RELEASE_SQL, [provider_id, session_id, None]) == []
    released = await db.db.query(virtual_repo.RELEASE_SQL, [provider2, session2, None])
    assert [r["offeringId"] for r in released] == [offering2]
    sib_payer = await world.player("List Sib")
    sib_out = await _ask(teacher, sib_payer, session_id)
    out_card2 = await cards_svc.read_join_card(db.db, sib_out, "family")
    async with tx() as t:
        await req_svc.take_back_request(t, sib_out, out_card2["version"])
    sib_live = await _ask(teacher, sib_payer, session_id)
    await db.db.query("UPDATE bookings SET created_at = '2026-01-01T00:00:00Z' WHERE id = ANY($1)", [[sib_live, sib_out]])
    sibs = await db.db.query(placing_repo.CONFIRM_REPEAT_SIBLINGS, [sib_payer["userId"], offering_id, sib_live])
    assert sib_out not in [r["id"] for r in sibs]
    assert (await setup_repo.coach_row(db.db, provider_id))["booked"] is True
    lone_teacher = await _coach("Lone Coach", "acct_test_w1_lone")
    assert lone_teacher["providerId"] is not None
    lone_group = await _level_class(lone_teacher)
    lone_session = await _session_id(lone_group["offering"]["id"])
    lone_only = await world.player("Lone Only")
    lone_only_id = await _ask(lone_teacher, lone_only, lone_session)
    lone_only_card = await cards_svc.read_join_card(db.db, lone_only_id, "family")
    async with tx() as t:
        await req_svc.take_back_request(t, lone_only_id, lone_only_card["version"])
    assert (await setup_repo.coach_row(db.db, lone_teacher["providerId"]))["booked"] is False


async def test_reinvite_after_withdraw(database: db.Db) -> None:
    from app.domains.bookings.coach_schemas import InvitePlayer
    from app.domains.bookings.service import coach_sessions as coach_sessions_svc

    teacher = await _coach()
    assert teacher["providerId"] is not None
    group = await _level_class(teacher)
    session_id = await _session_id(group["offering"]["id"])
    payer = await world.player("Back Bella")
    booking_id = await _ask(teacher, payer, session_id)
    card = await cards_svc.read_join_card(db.db, booking_id, "family")
    async with tx() as t:
        await req_svc.take_back_request(t, booking_id, card["version"])
    player_id = await _player_id(payer)
    placed = await coach_sessions_svc.invite_to_session(db.db, teacher["providerId"], session_id, InvitePlayer(player_id=player_id))
    assert placed["status"] == "invited"


async def test_promote_offers_and_admit_confirms_with_current_terms(database: db.Db) -> None:
    from app.domains.bookings.service import coach as coach_svc

    teacher = await _coach()
    assert teacher["providerId"] is not None
    group = await world.lesson(teacher, capacity=1, priceCents=4500, methods=["card", "venmo"])
    session_id = await _session_id(group["offering"]["id"])
    await world.booked(await world.player("Seat Sam"), session_id, method="venmo")
    wanda = await world.booked(await world.player("Wait Wanda"), session_id, method="venmo")
    wendy = await world.booked(await world.player("Wait Wendy"), session_id)
    await db.db.query("UPDATE sessions SET price_cents = 6500 WHERE id = $1", [session_id])
    await db.db.query("UPDATE providers SET cancel_window_hours = 12 WHERE id = $1", [teacher["providerId"]])
    [before] = await db.db.query("SELECT cancel_window_hours FROM bookings WHERE id = $1", [wanda["booking"]["id"]])
    async with tx() as t:
        await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE session_id = $1 AND status = 'confirmed'", [session_id])
        await promote_waitlist(t, await require_session(t, session_id))
    [offered] = await db.db.query("SELECT status, price_cents, cancel_window_hours FROM bookings WHERE id = $1", [wanda["booking"]["id"]])
    assert offered["status"] == "offered"
    assert offered["price_cents"] == 6500
    assert offered["cancel_window_hours"] == before["cancel_window_hours"]
    rows = await roster_svc.list_roster(db.db, teacher["providerId"], session_id)
    waiting = next(r for r in rows if r["bookingId"] == wendy["booking"]["id"])
    await coach_svc.admit_booking_strict(teacher["providerId"], wendy["booking"]["id"], waiting["version"], True)
    [row] = await db.db.query("SELECT status, price_cents, cancel_window_hours FROM bookings WHERE id = $1", [wendy["booking"]["id"]])
    assert row["status"] == "confirmed"
    assert row["price_cents"] == 6500
    assert row["cancel_window_hours"] == 12


async def test_check_ask_version(database: db.Db) -> None:
    teacher = await _coach()
    group = await _level_class(teacher)
    session_id = await _session_id(group["offering"]["id"])
    payer = await world.player("Version Vera")
    player_id = await _player_id(payer)
    quote = await cards_svc.read_join_quote(db.db, session_id, player_id)
    session = await require_session(db.db, session_id)
    async with tx() as t:
        await offers_svc.check_ask_version(t, session, player_id, quote["version"], None, payer["userId"])
        await offers_svc.check_ask_version(t, session, player_id, None, None, payer["userId"])
    await db.db.query("UPDATE sessions SET price_cents = 6500 WHERE id = $1", [session_id])
    session = await require_session(db.db, session_id)
    async with tx() as t:
        with pytest.raises(AppError) as stale:
            await offers_svc.check_ask_version(t, session, player_id, quote["version"], None, payer["userId"])
    assert stale.value.reason == "price_changed"
    assert stale.value.details["quote"]["priceCents"] == 6500
    old_id = await _ask(teacher, payer, session_id)
    fresh = await cards_svc.read_join_quote(db.db, session_id, player_id)
    async with tx() as t:
        await offers_svc.check_ask_version(t, session, player_id, fresh["version"], old_id, payer["userId"])
    old_card = await cards_svc.read_join_card(db.db, old_id, "coach")
    assert old_card["state"] == "superseded"


async def test_join_waitlist_needs_no_method(database: db.Db) -> None:
    teacher = await _coach()
    group = await world.lesson(teacher, capacity=1, priceCents=4000, methods=["card", "venmo"])
    session_id = await _session_id(group["offering"]["id"])
    await world.booked(await world.player("Seat Sam"), session_id, method="venmo")
    made = await world.booked(await world.player("Lee No Method"), session_id)
    assert made["booking"]["status"] == "waitlisted"
    booking_id = made["booking"]["id"]
    async with tx() as t:
        await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE session_id = $1 AND status = 'confirmed'", [session_id])
        await promote_waitlist(t, await require_session(t, session_id))
    place = await cards_svc.read_wait_place(db.db, booking_id, "family")
    assert place["state"] == "offered"
    taken = await offers_svc.take_offer_with_checkout(db.db, None, booking_id, place["version"], "card")
    assert taken["next"] == "checkout"


async def test_leave_notifies_both_sides(database: db.Db) -> None:
    teacher = await _coach()
    assert teacher["providerId"] is not None
    group = await _level_class(teacher)
    session_id = await _session_id(group["offering"]["id"])
    payer = await world.player("Priya Both")
    booking_id = await _ask(teacher, payer, session_id)
    card = await cards_svc.read_join_card(db.db, booking_id, "coach")
    async with tx() as t:
        await req_svc.waitlist_join_request(t, booking_id, card["version"])
    place = await cards_svc.read_wait_place(db.db, booking_id, "family")
    async with tx() as t:
        await req_svc.leave_waitlist(t, booking_id, place["version"])
    rows = await db.db.query("SELECT user_id, title FROM notifications WHERE kind = 'waitlist.left' ORDER BY title")
    assert [(r["user_id"], r["title"]) for r in rows] == [
        (teacher["userId"], "Priya Both left the waitlist"),
        (payer["userId"], "You left the waitlist"),
    ]


async def _clean(booking_id: str) -> None:
    [row] = await db.db.query("SELECT payment_status FROM bookings WHERE id = $1", [booking_id])
    assert row["payment_status"] == "none"
    [pay] = await db.db.query("SELECT count(*)::int AS n FROM payments WHERE booking_id = $1", [booking_id])
    assert pay["n"] == 0


async def _run_pay_way(tag: str, price_cents: int, join_method: str | None, take_method: Literal["card", "venmo", "zelle", "cash"] | None) -> None:
    from app.domains.packages.schemas import NewPackage
    from app.domains.packages.service import packages as packages_svc
    from app.domains.packages.service.sell import buy_package

    teacher = await _coach(f"Coach {tag}", f"acct_test_w1_{tag}")
    assert teacher["providerId"] is not None
    group = await world.lesson(teacher, capacity=1, priceCents=price_cents, **({"methods": ["card", "venmo", "zelle", "cash"]} if price_cents > 0 else {}))
    session_id = await _session_id(group["offering"]["id"])
    pack = await packages_svc.add_package(
        db.db,
        teacher["providerId"],
        NewPackage.model_validate({"name": "Pack", "credits": 4, "priceCents": 8000, "kinds": ["group"], "durationMinutes": 60}),
    )
    await world.booked(await world.player(f"Seat Sam {tag}"), session_id, method="venmo")

    async def _join(name: str) -> str:
        payer = await world.player(f"{name} {tag}")
        purchase = await buy_package(db.db, payer["userId"], payer["displayName"], pack["id"], "cash", None)
        await db.db.query("UPDATE package_purchases SET status = 'active' WHERE id = $1", [purchase["purchase"]["id"]])
        made = await world.booked(payer, session_id, **({"method": join_method} if join_method else {}))
        assert made["booking"]["status"] == "waitlisted"
        await _clean(made["booking"]["id"])
        return made["booking"]["id"]

    async def _credits() -> int:
        [left] = await db.db.query(
            "SELECT COALESCE(sum(credits_total - credits_used), 0)::int AS n FROM package_purchases WHERE provider_id = $1",
            [teacher["providerId"]],
        )
        return left["n"]

    first_id = await _join("First Fran")
    second_id = await _join("Second Sam")
    assert await _credits() == 8
    first = await cards_svc.read_wait_place(db.db, first_id, "family")
    async with tx() as t:
        await req_svc.leave_waitlist(t, first_id, first["version"])
    moved = await cards_svc.read_wait_place(db.db, second_id, "family")
    assert moved["position"] == 1
    await _clean(second_id)
    assert await _credits() == 8
    async with tx() as t:
        await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE session_id = $1 AND status = 'confirmed'", [session_id])
        await promote_waitlist(t, await require_session(t, session_id))
    offered = await cards_svc.read_wait_place(db.db, second_id, "family")
    assert offered["state"] == "offered"
    await _clean(second_id)
    assert await _credits() == 8
    await db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '1 minute' WHERE id = $1", [second_id])
    with pytest.raises(AppError) as expired:
        await offers_svc.take_offer_with_checkout(db.db, None, second_id, offered["version"], take_method)
    assert expired.value.reason == "offer_expired"
    await _clean(second_id)
    assert await _credits() == 8
    filled = await world.booked(await world.player(f"Seat Sam 2 {tag}"), session_id, method="venmo")
    assert filled["booking"]["status"] == "confirmed"
    third_id = await _join("Third Theo")
    async with tx() as t:
        await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE id = $1", [filled["booking"]["id"]])
        await promote_waitlist(t, await require_session(t, session_id))
    give = await cards_svc.read_wait_place(db.db, third_id, "family")
    assert give["state"] == "offered"
    ended = await offers_svc.decline_offer_checked(db.db, third_id, give["version"])
    assert ended["state"] == "ended"
    await _clean(third_id)
    assert await _credits() == 12
    refilled = await world.booked(await world.player(f"Seat Sam 3 {tag}"), session_id, method="venmo")
    assert refilled["booking"]["status"] == "confirmed"
    fourth_id = await _join("Fourth Fern")
    async with tx() as t:
        await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE id = $1", [refilled["booking"]["id"]])
        await promote_waitlist(t, await require_session(t, session_id))
    take = await cards_svc.read_wait_place(db.db, fourth_id, "family")
    done = await offers_svc.take_offer_with_checkout(db.db, None, fourth_id, take["version"], take_method, take_method in ("venmo", "zelle"))
    [row] = await db.db.query("SELECT status, payment_status FROM bookings WHERE id = $1", [fourth_id])
    [pay] = await db.db.query("SELECT count(*)::int AS n FROM payments WHERE booking_id = $1", [fourth_id])
    if take_method == "card":
        assert done["next"] == "checkout" and pay["n"] == 1
    elif price_cents <= 0:
        assert (done["next"], row["status"], row["payment_status"], pay["n"]) == ("confirmed", "confirmed", "none", 0)
    else:
        assert (done["next"], row["status"], row["payment_status"], pay["n"]) == ("confirmed", "confirmed", "due", 0)
    if take_method == "card":
        again_out = await offers_svc.take_offer_with_checkout(db.db, None, fourth_id, take["version"], take_method)
        assert again_out["next"] == "checkout"
    else:
        with pytest.raises(AppError):
            await offers_svc.take_offer_with_checkout(db.db, None, fourth_id, take["version"], take_method)
    [again] = await db.db.query("SELECT count(*)::int AS n FROM payments WHERE booking_id = $1", [fourth_id])
    assert again["n"] == pay["n"]
    assert await _credits() == 16


async def test_waitlist_steps_charge_nothing_for_every_pay_way(database: db.Db) -> None:
    await _run_pay_way("card", 4000, "card", "card")
    await _run_pay_way("venmo", 4000, "venmo", "venmo")
    await _run_pay_way("zelle", 4000, "zelle", "zelle")
    await _run_pay_way("cash", 4000, "cash", "cash")
    await _run_pay_way("chooseless", 4000, None, "card")
    await _run_pay_way("free", 0, None, None)


async def test_story_fill_join_offer_take_decline_expire(database: db.Db) -> None:
    teacher = await _coach("Story Sal", "acct_test_w1_story")
    group = await world.lesson(teacher, capacity=1, priceCents=4000, methods=["card", "venmo"])
    session_id = await _session_id(group["offering"]["id"])
    await world.booked(await world.player("Seat Sam"), session_id, method="venmo")
    lee = await world.booked(await world.player("Lee Story"), session_id)
    assert lee["booking"]["status"] == "waitlisted"
    kate = await world.booked(await world.player("Kate Story"), session_id, method="venmo")
    priya = await world.booked(await world.player("Priya Story"), session_id, method="venmo")
    await _clean(kate["booking"]["id"])
    async with tx() as t:
        await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE session_id = $1 AND status = 'confirmed'", [session_id])
        await promote_waitlist(t, await require_session(t, session_id))
    lee_place = await cards_svc.read_wait_place(db.db, lee["booking"]["id"], "family")
    assert lee_place["state"] == "offered"
    assert lee_place["offerExpiresAt"] is not None
    taken = await offers_svc.take_offer_with_checkout(db.db, None, lee["booking"]["id"], lee_place["version"], "card")
    assert taken["next"] == "checkout"
    async with tx() as t:
        await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE id = $1", [lee["booking"]["id"]])
        await promote_waitlist(t, await require_session(t, session_id))
    kate_place = await cards_svc.read_wait_place(db.db, kate["booking"]["id"], "family")
    assert kate_place["state"] == "offered"
    declined = await offers_svc.decline_offer_checked(db.db, kate["booking"]["id"], kate_place["version"])
    assert declined["state"] == "ended"
    priya_place = await cards_svc.read_wait_place(db.db, priya["booking"]["id"], "family")
    assert priya_place["state"] == "offered"
    await db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '1 minute' WHERE id = $1", [priya["booking"]["id"]])
    with pytest.raises(AppError) as gone:
        await offers_svc.take_offer_with_checkout(db.db, None, priya["booking"]["id"], priya_place["version"], "venmo")
    assert gone.value.reason == "offer_expired"
    [open] = await db.db.query("SELECT count(*)::int AS n FROM bookings WHERE session_id = $1 AND status IN ('offered', 'waitlisted')", [session_id])
    assert open["n"] == 0
    back = await world.booked(await world.player("Back Bella"), session_id, method="venmo")
    assert back["booking"]["status"] == "confirmed"


async def test_remove_from_waitlist_accepts_the_roster_version(database: db.Db) -> None:
    teacher = await _coach()
    assert teacher["providerId"] is not None
    group = await world.lesson(teacher, capacity=1, priceCents=4000, methods=["card", "venmo"])
    session_id = await _session_id(group["offering"]["id"])
    await world.booked(await world.player("Seat Sam"), session_id, method="venmo")
    gone = await world.booked(await world.player("Gone Gail"), session_id, method="venmo")
    rows = await roster_svc.list_roster(db.db, teacher["providerId"], session_id)
    waiting = next(r for r in rows if r["bookingId"] == gone["booking"]["id"])
    ended = await offers_svc.remove_from_waitlist_checked(db.db, gone["booking"]["id"], waiting["version"])
    assert ended["state"] == "ended"
    assert ended["endReason"] == "removed"
    other = await world.booked(await world.player("Other Otis"), session_id, method="venmo")
    await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE session_id = $1 AND status = 'confirmed'", [session_id])
    with pytest.raises(AppError) as stale:
        await offers_svc.remove_from_waitlist_checked(db.db, other["booking"]["id"], waiting["version"])
    assert stale.value.reason == "version_changed"


async def test_family_list_carries_waitlist_positions(database: db.Db) -> None:
    from app.domains.bookings.service import queries as booking_queries_svc

    teacher = await _coach()
    group = await world.lesson(teacher, capacity=1, priceCents=4000, methods=["card", "venmo"])
    session_id = await _session_id(group["offering"]["id"])
    sam = await world.player("Seat Sam")
    await world.booked(sam, session_id, method="venmo")
    first = await world.player("First Fran")
    await world.booked(first, session_id, method="venmo")
    second = await world.player("Second Sam")
    await world.booked(second, session_id, method="venmo")
    sam_rows = await booking_queries_svc.list_my_bookings(db.db, sam["userId"], "upcoming")
    assert [(r["status"], r["position"]) for r in sam_rows] == [("confirmed", None)]
    first_rows = await booking_queries_svc.list_my_bookings(db.db, first["userId"], "upcoming")
    assert [(r["status"], r["position"]) for r in first_rows] == [("waitlisted", 1)]
    second_rows = await booking_queries_svc.list_my_bookings(db.db, second["userId"], "upcoming")
    assert [(r["status"], r["position"]) for r in second_rows] == [("waitlisted", 2)]


async def test_level_mismatch_joins_the_waitlist_when_full(database: db.Db) -> None:
    teacher = await _coach()
    group = await _level_class(teacher, capacity=1)
    session_id = await _session_id(group["offering"]["id"])
    insider = await world.player("Inside Ingrid")
    [seat] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [insider["userId"]])
    await db.db.query("UPDATE players SET utr_singles = 7.0 WHERE id = $1", [seat["id"]])
    filled = await world.booked(insider, session_id, method="venmo")
    assert filled["booking"]["status"] == "confirmed"
    maya = await world.player("Maya Outside")
    [out] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [maya["userId"]])
    await db.db.query("UPDATE players SET ntrp = 3.5 WHERE id = $1", [out["id"]])
    joined = await world.booked(maya, session_id)
    assert joined["booking"]["status"] == "waitlisted"
    roomy = await _level_class(teacher, capacity=8, startTime="19:00")
    asked = await world.booked(await world.player("Asking Amy"), await _session_id(roomy["offering"]["id"]), method="venmo")
    assert asked["booking"]["status"] == "requested"


async def test_ask_needs_no_method_and_accept_confirms(database: db.Db) -> None:
    from app.domains.bookings.service import placing as placing_svc

    teacher = await _coach()
    assert teacher["providerId"] is not None
    group = await _level_class(teacher)
    session_id = await _session_id(group["offering"]["id"])
    nina = await world.booked(await world.player("No Method Nina"), session_id)
    assert nina["booking"]["status"] == "requested"
    card = await cards_svc.read_join_card(db.db, nina["booking"]["id"], "coach")
    async with tx() as t:
        await req_svc.accept_join_request(t, nina["booking"]["id"], card["version"], False)
    [row] = await db.db.query("SELECT status, payment_status FROM bookings WHERE id = $1", [nina["booking"]["id"]])
    assert (row["status"], row["payment_status"]) == ("confirmed", "due")
    olga = await world.booked(await world.player("No Method Olga"), session_id)
    async with tx() as t:
        await placing_svc.approve_request(t, teacher["providerId"], olga["booking"]["id"])
    [row] = await db.db.query("SELECT status, payment_status FROM bookings WHERE id = $1", [olga["booking"]["id"]])
    assert (row["status"], row["payment_status"]) == ("confirmed", "due")
    vic = await world.booked(await world.player("Venmo Vic"), session_id, method="venmo")
    card = await cards_svc.read_join_card(db.db, vic["booking"]["id"], "coach")
    async with tx() as t:
        await req_svc.accept_join_request(t, vic["booking"]["id"], card["version"], False)
    [row] = await db.db.query("SELECT status, payment_status, pay_method FROM bookings WHERE id = $1", [vic["booking"]["id"]])
    assert (row["status"], row["payment_status"], row["pay_method"]) == ("confirmed", "due", "venmo")


async def test_take_with_card_after_session_sets_up_and_confirms(database: db.Db) -> None:
    from app.domains.settlement.service import simulator as simulator_svc

    teacher = await _coach("Mark Owner", "acct_test_w1_mark")
    group = await world.lesson(teacher, capacity=1, priceCents=4000, methods=["card", "venmo"], cardTiming="after_session")
    session_id = await _session_id(group["offering"]["id"])
    await world.booked(await world.player("Seat Sam"), session_id, method="venmo")
    made = await world.booked(await world.player("Card Cara"), session_id, method="card")
    async with tx() as t:
        await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE session_id = $1 AND status = 'confirmed'", [session_id])
        await promote_waitlist(t, await require_session(t, session_id))
    place = await cards_svc.read_wait_place(db.db, made["booking"]["id"], "family")
    assert place["state"] == "offered"
    taken = await offers_svc.take_offer_with_checkout(db.db, None, made["booking"]["id"], place["version"], "card")
    assert taken["next"] == "checkout"
    assert taken["checkoutUrl"]
    [setup] = await db.db.query("SELECT id, purpose, amount_cents FROM payments WHERE booking_id = $1", [made["booking"]["id"]])
    assert (setup["purpose"], setup["amount_cents"]) == ("card_setup", 0)
    await simulator_svc.simulate(db.db, "checkout", setup["id"])
    [row] = await db.db.query("SELECT status, payment_status FROM bookings WHERE id = $1", [made["booking"]["id"]])
    assert (row["status"], row["payment_status"]) == ("confirmed", "due")


async def test_creation_answer_carries_waitlist_positions(database: db.Db) -> None:
    teacher = await _coach()
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(teacher, capacity=1, priceCents=4000, methods=["card", "venmo"], audience="all")
    session_id = await _session_id(group["offering"]["id"])
    await world.booked(await world.player("Seat Sam"), session_id, method="venmo")
    first = await world.booked(await world.player("First Fran"), session_id)
    assert [(b["status"], b["position"]) for b in first["waitlisted"]] == [("waitlisted", 1)]
    parent = await world.player("Pat Parent")
    await world.junior(parent, "Kim Kid", 2015)
    [kid_row] = await db.db.query("SELECT id FROM players WHERE guardian_user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    await db.db.query("UPDATE players SET tier = 'beginner' WHERE id = $1", [kid_row["id"]])
    second = await world.booked(parent, session_id, waitlistPlayerIds=[kid_row["id"]])
    assert [(b["status"], b["position"]) for b in second["waitlisted"]] == [("waitlisted", 2)]


async def test_offered_place_carries_pay_options(database: db.Db) -> None:
    teacher = await _coach()
    group = await world.lesson(teacher, capacity=1, priceCents=5500, methods=["card", "venmo"])
    session_id = await _session_id(group["offering"]["id"])
    await world.booked(await world.player("Seat Sam"), session_id, method="venmo")
    made = await world.booked(await world.player("Offer Olive"), session_id, method="card")
    waiting = await cards_svc.read_wait_place(db.db, made["booking"]["id"], "family")
    assert waiting["payOptions"] is None
    async with tx() as t:
        await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE session_id = $1 AND status = 'confirmed'", [session_id])
        await promote_waitlist(t, await require_session(t, session_id))
    offered = await cards_svc.read_wait_place(db.db, made["booking"]["id"], "family")
    assert offered["state"] == "offered"
    assert offered["payOptions"] is not None
    by_method = {o["method"]: o for o in offered["payOptions"]}
    assert set(by_method) == {"card", "venmo"}
    assert by_method["card"]["priceCents"] == 5500
    assert by_method["card"]["totalCents"] == 5500 + by_method["card"]["processingFeeCents"]
    assert by_method["card"]["processingFeeCents"] > 0
    assert by_method["venmo"]["totalCents"] == 5500


async def test_quote_level_note_reads_the_full_sentence(database: db.Db) -> None:
    teacher = await _coach()
    group = await _level_class(teacher, levelSystem="ntrp", levelMin=3, levelMax=4, priceCents=3500)
    session_id = await _session_id(group["offering"]["id"])
    low = await world.player("Low Lou")
    [low_row] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [low["userId"]])
    await db.db.query("UPDATE players SET ntrp = 2.5 WHERE id = $1", [low_row["id"]])
    quote = await cards_svc.read_join_quote(db.db, session_id, low_row["id"])
    assert quote["levelNote"] == (
        "This group is NTRP 3–4. You’re NTRP 2.5, so Alex answers first. Nothing is charged until you’re in. If Alex accepts, you owe $35."
    )
    cross = await world.player("Cross Kim")
    [cross_row] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [cross["userId"]])
    await db.db.query("UPDATE players SET utr_singles = 5.0 WHERE id = $1", [cross_row["id"]])
    quote = await cards_svc.read_join_quote(db.db, session_id, cross_row["id"])
    assert quote["levelNote"] is not None and quote["levelNote"].startswith("This group is NTRP 3–4. You’re UTR 5, ")
    bare = await world.player("Bare Bo")
    [bare_row] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [bare["userId"]])
    quote = await cards_svc.read_join_quote(db.db, session_id, bare_row["id"])
    assert quote["levelNote"] is not None and "Unrated" not in quote["levelNote"] and "You’re" not in quote["levelNote"]


async def test_read_join_cards_reads_many_and_skips_missing(database: db.Db) -> None:
    teacher = await _coach()
    group = await _level_class(teacher)
    session_id = await _session_id(group["offering"]["id"])
    first = await _ask(teacher, await world.player("Batch Beth"), session_id)
    second = await _ask(teacher, await world.player("Batch Bart"), session_id)
    cards = await req_svc.read_join_cards(db.db, [first, second, second, "bkg_missing"], "coach")
    assert set(cards) == {first, second}
    assert [cards[first]["state"], cards[second]["state"]] == ["open", "open"]


async def test_transitions_call_post_join_when_present(database: db.Db) -> None:
    import sys
    import types

    calls: list[str] = []

    async def fake_post_join(t: db.Db, request_id: str) -> None:
        calls.append(request_id)

    module = types.ModuleType("app.domains.chat.service.joins")
    module.post_join = fake_post_join  # type: ignore[attr-defined]
    sys.modules["app.domains.chat.service.joins"] = module
    try:
        teacher = await _coach()
        group = await _level_class(teacher)
        session_id = await _session_id(group["offering"]["id"])
        accept_id = await _ask(teacher, await world.player("Join Jenna"), session_id)
        card = await cards_svc.read_join_card(db.db, accept_id, "coach")
        async with tx() as t:
            await req_svc.accept_join_request(t, accept_id, card["version"], False)
        wait_id = await _ask(teacher, await world.player("Join Jake"), session_id)
        card = await cards_svc.read_join_card(db.db, wait_id, "coach")
        async with tx() as t:
            await req_svc.waitlist_join_request(t, wait_id, card["version"])
        decline_id = await _ask(teacher, await world.player("Join Jade"), session_id)
        card = await cards_svc.read_join_card(db.db, decline_id, "coach")
        async with tx() as t:
            await req_svc.decline_join_request(t, decline_id, card["version"])
        back_id = await _ask(teacher, await world.player("Join Joe"), session_id)
        card = await cards_svc.read_join_card(db.db, back_id, "family")
        async with tx() as t:
            await req_svc.take_back_request(t, back_id, card["version"])
    finally:
        del sys.modules["app.domains.chat.service.joins"]
    assert calls == [accept_id, accept_id, wait_id, wait_id, decline_id, decline_id, back_id, back_id]


async def test_join_card_carries_the_level_it_needs(database: db.Db) -> None:
    teacher = await _coach()
    group = await _level_class(teacher)
    session_id = await _session_id(group["offering"]["id"])
    booking_id = await _ask(teacher, await world.player("Level Lisa"), session_id)
    assert (await _card(booking_id))["levelNeeds"] == "6–8"
    plain = await world.lesson(teacher, capacity=8, priceCents=4500, methods=["card", "venmo"], startDate=world.in_days(5), levelTiers=["advanced"])
    open_id = await _ask(teacher, await world.player("Open Owen"), await _session_id(plain["offering"]["id"]))
    assert (await _card(open_id))["levelNeeds"] is None


async def test_roster_allowed_covers_every_state(database: db.Db) -> None:
    from app.domains.bookings.coach_schemas import InvitePlayer
    from app.domains.bookings.service import coach_sessions as coach_sessions_svc
    from app.domains.settlement.service import simulator as simulator_svc

    teacher = await _coach("Roster Ron", "acct_test_w1_roster")
    assert teacher["providerId"] is not None
    group = await world.lesson(teacher, capacity=4, priceCents=4000, methods=["card", "venmo"])
    session_id = await _session_id(group["offering"]["id"])
    due = await world.booked(await world.player("Due Dan"), session_id, method="venmo")
    card = await world.booked(await world.player("Card Cara"), session_id, method="card")
    [setup] = await db.db.query("SELECT id FROM payments WHERE booking_id = $1 AND status = 'pending'", [card["booking"]["id"]])
    await simulator_svc.simulate(db.db, "checkout", setup["id"])
    await world.booked(await world.player("Seat Sam"), session_id, method="venmo")
    invitee = await world.player("Invite Ivan")
    [row] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [invitee["userId"]])
    other = await world.lesson(teacher, capacity=8, priceCents=0, startDate=world.in_days(5))
    await world.booked(invitee, await _session_id(other["offering"]["id"]))
    await coach_sessions_svc.invite_to_session(db.db, teacher["providerId"], session_id, InvitePlayer(player_id=row["id"]))
    waiter = await world.booked(await world.player("Wait Wanda"), session_id, method="venmo")
    rows = await roster_svc.list_roster(db.db, teacher["providerId"], session_id)
    by_id = {r["bookingId"]: r for r in rows}
    assert by_id[due["booking"]["id"]]["allowed"] == ["remind", "mark_paid"]
    assert by_id[card["booking"]["id"]]["allowed"] == []
    assert by_id[waiter["booking"]["id"]]["allowed"] == ["admit", "remove"]
    invited = next(r for r in rows if r["state"] == "invited")
    assert invited["allowed"] == ["remind"]
    async with tx() as t:
        await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE id = $1", [due["booking"]["id"]])
        await promote_waitlist(t, await require_session(t, session_id))
    rows = await roster_svc.list_roster(db.db, teacher["providerId"], session_id)
    by_id = {r["bookingId"]: r for r in rows}
    assert by_id[waiter["booking"]["id"]]["allowed"] == ["remove"]


async def _run_accept_way(tag: str, price_cents: int, ask_method: str | None, card_timing: str | None = None, prepaid: bool = False) -> None:
    from app.domains.packages.schemas import NewPackage
    from app.domains.packages.service import packages as packages_svc
    from app.domains.packages.service.sell import buy_package

    teacher = await _coach(f"Accept {tag}", f"acct_test_w1_acc{tag}")
    assert teacher["providerId"] is not None
    changes: dict[str, Any] = {"priceCents": price_cents}
    if price_cents > 0:
        changes["methods"] = ["card", "venmo", "zelle", "cash"]
    else:
        changes["methods"] = []
    if card_timing is not None:
        changes["cardTiming"] = card_timing
    group = await _level_class(teacher, **changes)
    session_id = await _session_id(group["offering"]["id"])
    payer = await world.player(f"Ask Anna {tag}")
    purchase_id = None
    if prepaid:
        pack = await packages_svc.add_package(
            db.db,
            teacher["providerId"],
            NewPackage.model_validate({"name": "Pack", "credits": 4, "priceCents": 8000, "kinds": ["group"], "durationMinutes": 60}),
        )
        purchase = await buy_package(db.db, payer["userId"], payer["displayName"], pack["id"], "cash", None)
        purchase_id = purchase["purchase"]["id"]
        await db.db.query("UPDATE package_purchases SET status = 'active' WHERE id = $1", [purchase_id])
    made = await world.booked(payer, session_id, **({"method": ask_method} if ask_method else {}))
    assert made["booking"]["status"] == "requested"
    booking_id = made["booking"]["id"]
    card = await cards_svc.read_join_card(db.db, booking_id, "coach")
    async with tx() as t:
        await req_svc.accept_join_request(t, booking_id, card["version"], False)
    [row] = await db.db.query("SELECT status, payment_status, pay_method FROM bookings WHERE id = $1", [booking_id])
    [pay] = await db.db.query("SELECT count(*)::int AS n FROM payments WHERE booking_id = $1", [booking_id])
    assert pay["n"] == 0
    if price_cents <= 0:
        assert (row["status"], row["payment_status"]) == ("confirmed", "none")
    else:
        assert (row["status"], row["payment_status"]) == ("confirmed", "due")
    if ask_method is not None:
        assert row["pay_method"] == (None if ask_method == "card" else ask_method)
    if purchase_id is not None:
        [left] = await db.db.query("SELECT (credits_total - credits_used)::int AS n FROM package_purchases WHERE id = $1", [purchase_id])
        assert left["n"] == 4


async def test_accept_bills_once_for_every_pay_way(database: db.Db) -> None:
    await _run_accept_way("cardnow", 4500, "card")
    await _run_accept_way("cardafter", 4500, "card", "after_session")
    await _run_accept_way("venmo", 4500, "venmo")
    await _run_accept_way("zelle", 4500, "zelle")
    await _run_accept_way("cash", 4500, "cash")
    await _run_accept_way("free", 0, None)
    await _run_accept_way("prepaid", 4500, "venmo", prepaid=True)


async def test_approve_stops_when_the_class_changed_after_the_player_asked(database: db.Db) -> None:
    from app.domains.bookings.service import placing as placing_svc

    teacher = await _coach("Approve Abe", "acct_test_w1_changed")
    assert teacher["providerId"] is not None
    group = await _level_class(teacher)
    session_id = await _session_id(group["offering"]["id"])
    booking_id = await _ask(teacher, await world.player("Ask Ada"), session_id)
    await db.db.query("UPDATE sessions SET price_cents = 6500 WHERE id = $1", [session_id])
    for over in (False, True):
        with pytest.raises(AppError) as changed:
            async with tx() as t:
                await placing_svc.approve_request(t, teacher["providerId"], booking_id, None, over)
        assert changed.value.reason == "request_changed"
    [row] = await db.db.query("SELECT status, payment_status AS paid FROM bookings WHERE id = $1", [booking_id])
    assert (row["status"], row["paid"]) == ("requested", "none")
    await db.db.query("UPDATE sessions SET price_cents = 4500 WHERE id = $1", [session_id])
    async with tx() as t:
        done = await placing_svc.approve_request(t, teacher["providerId"], booking_id)
    assert (done["status"], done["paymentStatus"], done["priceCents"]) == ("confirmed", "due", 4500)


async def test_a_class_on_a_court_is_accepted_until_the_court_changes(database: db.Db) -> None:
    from app.domains.bookings.service import placing as placing_svc
    from app.domains.coaches.service import courts as courts_svc

    teacher = await _coach("Court Cora", "acct_test_w1_court")
    provider_id = teacher["providerId"]
    assert provider_id is not None
    home = await courts_svc.add_court(db.db, provider_id, {"name": "Fremont Tennis Center"})
    other = await courts_svc.add_court(db.db, provider_id, {"name": "Central Park Courts"})
    group = await _level_class(teacher, courtId=home["id"])
    session_id = await _session_id(group["offering"]["id"])
    first = await _ask(teacher, await world.player("Ask Ana"), session_id)
    card = await _card(first)
    assert (card["changed"], card["acceptAllowed"]) == (None, True)
    assert (await _accept(first, card["version"]))["state"] == "accepted"
    second = await _ask(teacher, await world.player("Ask Ben"), session_id)
    async with tx() as t:
        done = await placing_svc.approve_request(t, provider_id, second)
    assert (done["status"], done["paymentStatus"]) == ("confirmed", "due")
    third = await _ask(teacher, await world.player("Ask Cleo"), session_id)
    await db.db.query("UPDATE sessions SET court_id = $2 WHERE id = $1", [session_id, other["id"]])
    moved = await _card(third)
    assert moved["changed"] == [{"field": "place", "old": "Fremont Tennis Center", "new": "Central Park Courts"}]
    with pytest.raises(AppError) as refused:
        async with tx() as t:
            await placing_svc.approve_request(t, provider_id, third)
    assert refused.value.reason == "request_changed"


async def test_approve_full_asks_first_then_ninth(database: db.Db) -> None:
    from app.domains.bookings.service import placing as placing_svc

    teacher = await _coach("Approve Ann", "acct_test_w1_appr")
    assert teacher["providerId"] is not None
    group = await _level_class(teacher, capacity=1)
    session_id = await _session_id(group["offering"]["id"])
    asked = await world.booked(await world.player("Ask Amy"), session_id, method="venmo")
    assert asked["booking"]["status"] == "requested"
    rows = await roster_svc.list_roster(db.db, teacher["providerId"], session_id)
    insider = await world.player("Inside Ingrid")
    [seat] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [insider["userId"]])
    await db.db.query("UPDATE players SET utr_singles = 7.0 WHERE id = $1", [seat["id"]])
    filled = await world.booked(insider, session_id, method="venmo")
    assert filled["booking"]["status"] == "confirmed"
    async with tx() as t:
        with pytest.raises(AppError) as stale:
            await placing_svc.approve_request(t, teacher["providerId"], asked["booking"]["id"], rows[0]["version"])
    assert stale.value.reason == "players_changed"
    async with tx() as t:
        with pytest.raises(AppError) as full:
            await placing_svc.approve_request(t, teacher["providerId"], asked["booking"]["id"])
    assert full.value.reason == "class_full"
    assert full.value.details["wouldMake"] == 2
    async with tx() as t:
        done = await placing_svc.approve_request(t, teacher["providerId"], asked["booking"]["id"], None, True)
    assert done["status"] == "confirmed"
