from __future__ import annotations

import pytest

from app.core import db
from app.core.db import tx
from app.core.ids import new_id
from app.domains.bookings.service import blocks as blocks_svc
from app.domains.bookings.service import cancelling as cancelling_svc
from app.domains.bookings.service import invites as invites_svc
from app.domains.bookings.service import placing as placing_svc
from app.domains.bookings.service.allocation_holds import expire_holds
from tests import world


async def _session_id(offering_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    return row["id"]


async def _coach(name: str = "Alex Rivera"):
    teacher = await world.coach(name)
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', stripe_account_id = 'acct_test_coach', charges_enabled = true WHERE id = $1",
        [teacher["providerId"]],
    )
    return teacher


async def _book_as(parent, session_id: str, name: str, birth_year: int, status: str, via: str = "playerIds") -> str:
    junior = await world.junior(parent, name, birth_year)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    placed = await world.booked(parent, session_id, **{via: [junior["id"]]})
    booking_id = placed["booking"]["id"]
    if placed["booking"]["status"] != status:
        await db.db.query("UPDATE bookings SET status = $2, updated_at = now() WHERE id = $1", [booking_id, status])
    return booking_id


async def _statuses(ids: list[str]) -> dict[str, str]:
    rows = await db.db.query("SELECT id, status FROM bookings WHERE id = ANY($1)", [ids])
    return {r["id"]: r["status"] for r in rows}


async def test_pair_close_ends_everything_open_and_keeps_bookings(database: db.Db) -> None:
    teacher = await _coach()
    parent = await world.player("Dave Kim")
    assert teacher["providerId"] is not None
    group = await world.lesson(teacher, audience="all", capacity=10)
    session_id = await _session_id(group["offering"]["id"])
    requested = await _book_as(parent, session_id, "Noah", 2016, "requested", "requestPlayerIds")
    invited = await _book_as(parent, session_id, "Leo", 2017, "invited")
    offered = await _book_as(parent, session_id, "Mia", 2015, "offered")
    waitlisted = await _book_as(parent, session_id, "Ava", 2014, "waitlisted")
    held = await _book_as(parent, session_id, "Eli", 2013, "held")
    kept = await _book_as(parent, session_id, "Zoe", 2012, "confirmed")
    [before_msgs] = await db.db.query("SELECT count(*) AS n FROM messages")
    [before_chat] = await db.db.query("SELECT count(*) AS n FROM notifications WHERE kind LIKE 'chat.%'")
    async with tx() as t:
        done = await blocks_svc.end_everything_between(t, teacher["userId"], parent["userId"])
    assert done["closed"] == {"bookings": 5, "registrations": 0, "lessonRequests": 0}
    assert await _statuses([requested, invited, offered, waitlisted, held, kept]) == {
        requested: "declined",
        invited: "expired",
        offered: "expired",
        waitlisted: "expired",
        held: "expired",
        kept: "confirmed",
    }
    [after_msgs] = await db.db.query("SELECT count(*) AS n FROM messages")
    [after_chat] = await db.db.query("SELECT count(*) AS n FROM notifications WHERE kind LIKE 'chat.%'")
    assert after_msgs["n"] == before_msgs["n"]
    assert after_chat["n"] == before_chat["n"]


async def test_pair_close_is_the_same_whoever_blocked(database: db.Db) -> None:
    teacher = await _coach()
    first = await world.player("Maya Chen")
    second = await world.player("Kate Lin")
    assert teacher["providerId"] is not None
    group = await world.lesson(teacher, audience="all", capacity=10)
    session_id = await _session_id(group["offering"]["id"])
    mine = await _book_as(first, session_id, "Mo", 2016, "requested", "requestPlayerIds")
    theirs = await _book_as(second, session_id, "Jo", 2017, "waitlisted")
    async with tx() as t:
        await blocks_svc.end_everything_between(t, first["userId"], teacher["userId"])
    assert await _statuses([mine, theirs]) == {mine: "declined", theirs: "waitlisted"}
    async with tx() as t:
        await blocks_svc.end_everything_between(t, teacher["userId"], second["userId"])
    assert await _statuses([mine, theirs]) == {mine: "declined", theirs: "expired"}


async def test_pair_close_frees_spots_for_the_next_waiters(database: db.Db) -> None:
    teacher = await _coach()
    leaver = await world.player("Maya Chen")
    next_up = await world.player("Kate Lin")
    assert teacher["providerId"] is not None
    group = await world.lesson(teacher, audience="all", capacity=1, priceCents=4000, methods=["card"])
    session_id = await _session_id(group["offering"]["id"])
    held = await _book_as(leaver, session_id, "Al", 2016, "offered")
    waiting = await _book_as(next_up, session_id, "Bo", 2017, "waitlisted")
    async with tx() as t:
        await blocks_svc.end_everything_between(t, teacher["userId"], leaver["userId"])
    assert await _statuses([held, waiting]) == {held: "expired", waiting: "offered"}


async def test_pair_close_runs_inside_the_caller_transaction(database: db.Db) -> None:
    teacher = await _coach()
    parent = await world.player("Dave Kim")
    assert teacher["providerId"] is not None
    group = await world.lesson(teacher, audience="all", capacity=10)
    session_id = await _session_id(group["offering"]["id"])
    invited = await _book_as(parent, session_id, "Cy", 2016, "invited")
    with pytest.raises(RuntimeError):
        async with tx() as t:
            await blocks_svc.end_everything_between(t, teacher["userId"], parent["userId"])
            raise RuntimeError("rollback")
    assert await _statuses([invited]) == {invited: "invited"}


async def test_pair_close_ends_lesson_requests(database: db.Db) -> None:
    teacher = await _coach()
    parent = await world.player("Maya Chen")
    assert teacher["providerId"] is not None
    mia = await world.junior(parent, "Mia", 2016)
    ava = await world.junior(parent, "Ava", 2017)
    wanted = new_id("lrq")
    queued = new_id("lrq")
    await db.db.query(
        "INSERT INTO lesson_requests (id, coach_provider_id, player_id, booked_by_user_id, status)"
        " VALUES ($1, $2, $3, $5, 'requested'), ($4, $2, $6, $5, 'waitlisted')",
        [wanted, teacher["providerId"], mia["id"], queued, parent["userId"], ava["id"]],
    )
    async with tx() as t:
        done = await blocks_svc.end_everything_between(t, parent["userId"], teacher["userId"])
    assert done["closed"]["lessonRequests"] == 2
    rows = await db.db.query("SELECT id, status FROM lesson_requests WHERE id = ANY($1)", [[wanted, queued]])
    assert {r["id"]: r["status"] for r in rows} == {wanted: "expired", queued: "expired"}


async def test_child_close_ends_only_that_child_requests(database: db.Db) -> None:
    teacher = await _coach()
    parent = await world.player("Dave Kim")
    assert teacher["providerId"] is not None
    noah = await world.junior(parent, "Noah", 2016)
    leo = await world.junior(parent, "Leo", 2018)
    group = await world.lesson(teacher, audience="all", capacity=10)
    session_id = await _session_id(group["offering"]["id"])
    [noah_row] = await db.db.query("SELECT id FROM players WHERE id = $1", [noah["id"]])
    await db.db.query(
        "INSERT INTO bookings (id, session_id, offering_id, provider_id, player_id, player_name, booked_by_user_id, status, price_cents)"
        " VALUES ($1, $2, $3, $4, $5, 'Noah', $6, 'requested', 0)",
        [new_id("bkg"), session_id, group["offering"]["id"], teacher["providerId"], noah_row["id"], parent["userId"]],
    )
    [leo_row] = await db.db.query("SELECT id FROM players WHERE id = $1", [leo["id"]])
    await db.db.query(
        "INSERT INTO bookings (id, session_id, offering_id, provider_id, player_id, player_name, booked_by_user_id, status, price_cents)"
        " VALUES ($1, $2, $3, $4, $5, 'Leo', $6, 'requested', 0)",
        [new_id("bkg"), session_id, group["offering"]["id"], teacher["providerId"], leo_row["id"], parent["userId"]],
    )
    wanted = new_id("lrq")
    await db.db.query(
        "INSERT INTO lesson_requests (id, coach_provider_id, player_id, booked_by_user_id, status) VALUES ($1, $2, $3, $4, 'requested')",
        [wanted, teacher["providerId"], noah_row["id"], parent["userId"]],
    )
    async with tx() as t:
        done = await blocks_svc.end_child_requests(t, noah_row["id"])
    assert done["closed"] == {"bookings": 1, "lessonRequests": 1}
    assert len(done["bookingIds"]) == 1 and done["lessonRequestIds"] == [wanted]
    [noah_booking] = await db.db.query("SELECT status FROM bookings WHERE player_id = $1", [noah_row["id"]])
    [leo_booking] = await db.db.query("SELECT status FROM bookings WHERE player_id = $1", [leo_row["id"]])
    assert (noah_booking["status"], leo_booking["status"]) == ("declined", "requested")
    [request] = await db.db.query("SELECT status FROM lesson_requests WHERE id = $1", [wanted])
    assert request["status"] == "expired"


async def test_cancel_for_move_is_free_and_quiet(database: db.Db) -> None:
    teacher = await _coach()
    parent = await world.player("Maya Chen")
    assert teacher["providerId"] is not None
    group = await world.lesson(teacher, audience="all", capacity=10)
    session_id = await _session_id(group["offering"]["id"])
    placed = await world.booked(parent, session_id)
    [before] = await db.db.query("SELECT count(*) AS n FROM notifications WHERE user_id = ANY($1)", [[teacher["userId"], parent["userId"]]])
    async with tx() as t:
        done = await cancelling_svc.cancel_for_move(t, placed["booking"]["id"])
    assert done["booking"]["status"] == "cancelled"
    [row] = await db.db.query('SELECT moved_by_coach AS "movedByCoach" FROM bookings WHERE id = $1', [placed["booking"]["id"]])
    assert row["movedByCoach"] is True
    [after] = await db.db.query("SELECT count(*) AS n FROM notifications WHERE user_id = ANY($1)", [[teacher["userId"], parent["userId"]]])
    assert after["n"] == before["n"]


async def _invited_request(teacher, parent, session_id: str, name: str) -> tuple[str, str]:
    junior = await world.junior(parent, name, 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    placed = await world.booked(parent, session_id, playerIds=[junior["id"]])
    booking_id = placed["booking"]["id"]
    await db.db.query("UPDATE bookings SET status = 'invited', offer_expires_at = now() + interval '1 day' WHERE id = $1", [booking_id])
    request_id = new_id("lrq")
    await db.db.query(
        "INSERT INTO lesson_requests (id, coach_provider_id, player_id, booked_by_user_id, status, invite_booking_id) VALUES ($1, $2, $3, $4, 'invited', $5)",
        [request_id, teacher["providerId"], junior["id"], parent["userId"], booking_id],
    )
    return booking_id, request_id


async def _request_status(request_id: str) -> str:
    [row] = await db.db.query("SELECT status FROM lesson_requests WHERE id = $1", [request_id])
    return row["status"]


async def test_pair_close_ends_invited_requests_and_allows_asking_again(database: db.Db) -> None:
    teacher = await _coach()
    parent = await world.player("Maya Chen")
    assert teacher["providerId"] is not None
    group = await world.lesson(teacher, audience="all", capacity=10)
    session_id = await _session_id(group["offering"]["id"])
    _, request_id = await _invited_request(teacher, parent, session_id, "Mia")
    async with tx() as t:
        done = await blocks_svc.end_everything_between(t, teacher["userId"], parent["userId"])
    assert done["closed"] == {"bookings": 1, "registrations": 0, "lessonRequests": 1}
    assert await _request_status(request_id) == "expired"
    [junior] = await db.db.query("SELECT player_id AS id FROM lesson_requests WHERE id = $1", [request_id])
    again = new_id("lrq")
    await db.db.query(
        "INSERT INTO lesson_requests (id, coach_provider_id, player_id, booked_by_user_id, status) VALUES ($1, $2, $3, $4, 'requested')",
        [again, teacher["providerId"], junior["id"], parent["userId"]],
    )
    assert await _request_status(again) == "requested"


async def test_declined_invite_ends_its_request(database: db.Db) -> None:
    teacher = await _coach()
    parent = await world.player("Maya Chen")
    assert teacher["providerId"] is not None
    group = await world.lesson(teacher, audience="all", capacity=10)
    session_id = await _session_id(group["offering"]["id"])
    booking_id, request_id = await _invited_request(teacher, parent, session_id, "Mia")
    async with tx() as t:
        await invites_svc.decline_invite(t, booking_id, True)
    assert await _request_status(request_id) == "ended"


async def test_expired_invite_ends_its_request(database: db.Db) -> None:
    teacher = await _coach()
    parent = await world.player("Maya Chen")
    assert teacher["providerId"] is not None
    group = await world.lesson(teacher, audience="all", capacity=10)
    session_id = await _session_id(group["offering"]["id"])
    booking_id, request_id = await _invited_request(teacher, parent, session_id, "Mia")
    await db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '1 hour' WHERE id = $1", [booking_id])
    assert await expire_holds(db.db) == 1
    assert await _request_status(request_id) == "ended"


async def test_accepted_invite_ends_its_request(database: db.Db) -> None:
    teacher = await _coach()
    parent = await world.player("Maya Chen")
    assert teacher["providerId"] is not None
    group = await world.lesson(teacher, audience="all", capacity=10)
    session_id = await _session_id(group["offering"]["id"])
    booking_id, request_id = await _invited_request(teacher, parent, session_id, "Mia")
    async with tx() as t:
        done = await placing_svc.accept_invite(t, booking_id)
    assert done["booking"]["status"] == "confirmed"
    assert await _request_status(request_id) == "accepted"


async def test_pair_close_ends_camp_signups_and_promotes(database: db.Db) -> None:
    teacher = await _coach()
    leaver = await world.player("Maya Chen")
    next_up = await world.player("Kate Lin")
    assert teacher["providerId"] is not None
    event = await world.camp(teacher)
    event_id = event["event"]["id"]
    await world.registered(leaver, event)
    await world.registered(next_up, event)
    [gone] = await db.db.query("SELECT id FROM event_registrations WHERE event_id = $1 AND booked_by_user_id = $2", [event_id, leaver["userId"]])
    [waiting] = await db.db.query("SELECT id FROM event_registrations WHERE event_id = $1 AND booked_by_user_id = $2", [event_id, next_up["userId"]])
    await db.db.query("UPDATE event_registrations SET status = 'offered' WHERE id = $1", [gone["id"]])
    await db.db.query("UPDATE event_registrations SET status = 'waitlisted' WHERE id = $1", [waiting["id"]])
    async with tx() as t:
        done = await blocks_svc.end_everything_between(t, teacher["userId"], leaver["userId"])
    assert done["closed"]["registrations"] == 1
    rows = await db.db.query("SELECT id, status FROM event_registrations WHERE id = ANY($1)", [[gone["id"], waiting["id"]]])
    assert {r["id"]: r["status"] for r in rows} == {gone["id"]: "expired", waiting["id"]: "confirmed"}


async def test_cancel_decline_no_charge_never_records_a_move(database: db.Db) -> None:
    teacher = await _coach()
    parent = await world.player("Maya Chen")
    assert teacher["providerId"] is not None
    group = await world.lesson(teacher, audience="all", capacity=10)
    session_id = await _session_id(group["offering"]["id"])
    placed = await world.booked(parent, session_id)
    await db.db.query("UPDATE sessions SET starts_at = now() + interval '1 hour', ends_at = now() + interval '2 hours' WHERE id = $1", [session_id])
    async with tx() as t:
        done = await cancelling_svc.cancel_decline_no_charge(t, placed["booking"]["id"])
    assert done["booking"]["status"] == "cancelled"
    [row] = await db.db.query('SELECT moved_by_coach AS "movedByCoach" FROM bookings WHERE id = $1', [placed["booking"]["id"]])
    assert row["movedByCoach"] is False
