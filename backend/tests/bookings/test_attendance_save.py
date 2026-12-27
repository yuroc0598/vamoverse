from __future__ import annotations

import pytest

from app.core import db
from app.core.errors import AppError
from app.domains.bookings.service import attendance_preview as preview_svc
from app.domains.bookings.service import everyone_came as came_svc
from app.domains.bookings.service.attendance import complete_sessions, mark_attendance
from app.domains.calendar.service.attendance import mark_everyone_came
from app.domains.events.service.family import register_family
from app.domains.events.signup_schemas import NewRegistration
from app.domains.payments.service.direct import sends_back_text
from tests import world


async def _session_id(offering_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    return row["id"]


async def _book_as(parent, session_id: str, name: str, birth_year: int) -> tuple[str, str]:
    junior = await world.junior(parent, name, birth_year)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    placed = await world.booked(parent, session_id, playerIds=[junior["id"]])
    booking_id = placed["booking"]["id"]
    await db.db.query("UPDATE bookings SET price_cents = 3000, pay_method = 'cash', payment_status = 'due' WHERE id = $1", [booking_id])
    return booking_id, junior["id"]


async def _lesson(teacher, title: str, capacity: int = 40) -> str:
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    lesson = await world.lesson(teacher, audience="all", capacity=capacity, title=title)
    return await _session_id(lesson["offering"]["id"])


async def _start(session_id: str) -> None:
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '1 hour', ends_at = now() + interval '1 hour' WHERE id = $1", [session_id])


async def _pay_card(booking_id: str, provider_id: str, payer_id: str) -> None:
    await db.db.query("UPDATE bookings SET payment_status = 'paid', pay_method = 'card', card_timing = 'at_booking' WHERE id = $1", [booking_id])
    await db.db.query(
        "INSERT INTO payments (id, provider_id, payer_user_id, purpose, booking_id, amount_cents, processing_fee_cents,"
        " mode, status, processor, idempotency_key)"
        " VALUES ($1, $2, $3, 'booking', $4, 3000, 121, 'checkout', 'succeeded', 'dev', $1)",
        [f"pay_{booking_id}", provider_id, payer_id, booking_id],
    )


async def _purchase(provider_id: str, payer_id: str) -> str:
    [pkg] = await db.db.query(
        "INSERT INTO packages (id, provider_id, name, credits, price_cents, kinds) VALUES ($1, $2, 'Ten pack', 10, 10000, '{private}') RETURNING id",
        [f"pkg_{payer_id}", provider_id],
    )
    [purchase] = await db.db.query(
        "INSERT INTO package_purchases (id, package_id, provider_id, owner_user_id, kinds, credits_total, credits_used, status)"
        " VALUES ($1, $2, $3, $4, '{private}', 10, 5, 'active') RETURNING id",
        [f"pp_{payer_id}", pkg["id"], provider_id, payer_id],
    )
    return purchase["id"]


async def _status(booking_id: str) -> tuple[str, str]:
    [row] = await db.db.query("SELECT status, payment_status AS payment FROM bookings WHERE id = $1", [booking_id])
    return (row["status"], row["payment"])


async def _requested(booking_id: str) -> int:
    [row] = await db.db.query("SELECT COALESCE(sum(refund_requested_cents), 0)::int AS n FROM payments WHERE booking_id = $1", [booking_id])
    return row["n"]


async def _notice(kind: str, booking_id: str) -> str:
    [row] = await db.db.query("SELECT body FROM notifications WHERE kind = $1 AND position($2 in dedupe_key) > 0", [kind, booking_id])
    return row["body"]


async def test_save_marks_came_and_absent(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    parent = await world.player("Rosa Diaz")
    session_id = await _lesson(teacher, "Save mixed")
    came_id, came_player = await _book_as(parent, session_id, "Noah", 2016)
    absent_id, absent_player = await _book_as(parent, session_id, "Leo", 2017)
    await db.db.query("UPDATE bookings SET payment_status = 'due', pay_method = 'venmo', card_timing = NULL WHERE id = $1", [came_id])
    await db.db.query("UPDATE bookings SET payment_status = 'paid_external', pay_method = 'venmo', no_show_fee_pct = 50 WHERE id = $1", [absent_id])
    await _start(session_id)
    facts = await preview_svc.session_attendance_facts(db.db, teacher["providerId"], session_id)
    done = await came_svc.everyone_came_to_session(teacher["providerId"], session_id, [absent_player], facts["version"])
    assert (done["marked"], done["saved"]) == (1, 2)
    assert await _status(came_id) == ("attended", "due")
    assert await _status(absent_id) == ("no_show", "paid_external")
    [due] = await db.db.query("SELECT amount_cents AS cents FROM refunds_due WHERE booking_id = $1", [absent_id])
    assert due["cents"] == 1500
    assert done["players"] == [{"playerId": absent_player, "came": False}, {"playerId": came_player, "came": True}]


async def test_same_save_twice_acts_once(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    parent = await world.player("Rosa Diaz")
    session_id = await _lesson(teacher, "Save twice")
    _, absent_player = await _book_as(parent, session_id, "Noah", 2016)
    await db.db.query(
        "UPDATE bookings SET payment_status = 'paid_external', pay_method = 'venmo', no_show_fee_pct = 50 WHERE booked_by_user_id = $1",
        [parent["userId"]],
    )
    await _start(session_id)
    first = await preview_svc.session_attendance_facts(db.db, teacher["providerId"], session_id)
    await came_svc.everyone_came_to_session(teacher["providerId"], session_id, [absent_player], first["version"])
    second = await preview_svc.session_attendance_facts(db.db, teacher["providerId"], session_id)
    assert second["version"] != first["version"]
    again = await came_svc.everyone_came_to_session(teacher["providerId"], session_id, [absent_player], second["version"])
    assert (again["marked"], again["saved"]) == (0, 0)
    [dues] = await db.db.query("SELECT count(*)::int AS n FROM refunds_due")
    [notices] = await db.db.query("SELECT count(*)::int AS n FROM notifications WHERE kind = 'booking.no_show'")
    assert (dues["n"], notices["n"]) == (1, 1)


async def test_save_without_version_is_the_old_way(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    parent = await world.player("Rosa Diaz")
    session_id = await _lesson(teacher, "Save old way")
    booking_id, _ = await _book_as(parent, session_id, "Noah", 2016)
    await db.db.query("UPDATE bookings SET payment_status = 'due', pay_method = 'venmo', card_timing = NULL WHERE id = $1", [booking_id])
    await _start(session_id)
    done = await came_svc.everyone_came_to_session(teacher["providerId"], session_id)
    assert (done["marked"], done["saved"]) == (1, 1)
    assert await _status(booking_id) == ("attended", "due")


async def test_stale_version_says_what_is_current(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    parent = await world.player("Rosa Diaz")
    session_id = await _lesson(teacher, "Save stale")
    booking_id, _ = await _book_as(parent, session_id, "Noah", 2016)
    await _start(session_id)
    stale = await preview_svc.session_attendance_facts(db.db, teacher["providerId"], session_id)
    await mark_attendance(db.db, teacher["providerId"], booking_id, "attended")
    with pytest.raises(AppError) as failed:
        await came_svc.everyone_came_to_session(teacher["providerId"], session_id, [], stale["version"])
    assert failed.value.reason == "stale_version"
    assert failed.value.details is not None and failed.value.details["version"] != stale["version"]
    assert failed.value.details["players"][0]["came"] is True


async def test_correction_takes_back_an_unsent_card_refund(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    parent = await world.player("Rosa Diaz")
    session_id = await _lesson(teacher, "Fix card pending")
    booking_id, player_id = await _book_as(parent, session_id, "Noah", 2016)
    await _pay_card(booking_id, teacher["providerId"], parent["userId"])
    await db.db.query("UPDATE bookings SET no_show_fee_pct = 0 WHERE id = $1", [booking_id])
    await _start(session_id)
    first = await preview_svc.session_attendance_facts(db.db, teacher["providerId"], session_id)
    await came_svc.everyone_came_to_session(teacher["providerId"], session_id, [player_id], first["version"])
    assert await _requested(booking_id) == 3000
    assert await _status(booking_id) == ("no_show", "refunded")
    second = await preview_svc.session_attendance_facts(db.db, teacher["providerId"], session_id)
    fixed = await came_svc.everyone_came_to_session(teacher["providerId"], session_id, [], second["version"])
    assert (fixed["marked"], fixed["saved"]) == (1, 1)
    assert await _requested(booking_id) == 0
    assert await _status(booking_id) == ("attended", "paid")
    [notices] = await db.db.query("SELECT count(*)::int AS n FROM notifications WHERE kind = 'booking.no_show'")
    assert notices["n"] == 0


async def test_correction_drops_a_smaller_bill(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    parent = await world.player("Rosa Diaz")
    session_id = await _lesson(teacher, "Fix bill")
    booking_id, player_id = await _book_as(parent, session_id, "Noah", 2016)
    await db.db.query("UPDATE bookings SET payment_status = 'due', pay_method = 'venmo', card_timing = NULL, no_show_fee_pct = 50 WHERE id = $1", [booking_id])
    await _start(session_id)
    first = await preview_svc.session_attendance_facts(db.db, teacher["providerId"], session_id)
    await came_svc.everyone_came_to_session(teacher["providerId"], session_id, [player_id], first["version"])
    [bill] = await db.db.query("SELECT balance_due_cents AS n FROM bookings WHERE id = $1", [booking_id])
    assert bill["n"] == 1500
    second = await preview_svc.session_attendance_facts(db.db, teacher["providerId"], session_id)
    await came_svc.everyone_came_to_session(teacher["providerId"], session_id, [], second["version"])
    [after] = await db.db.query("SELECT balance_due_cents AS n, payment_status AS payment FROM bookings WHERE id = $1", [booking_id])
    assert (after["n"], after["payment"]) == (None, "due")


async def test_correction_refuses_money_that_went_back(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    parent = await world.player("Rosa Diaz")
    session_id = await _lesson(teacher, "Fix refused")
    card_id, card_player = await _book_as(parent, session_id, "Noah", 2016)
    await _pay_card(card_id, teacher["providerId"], parent["userId"])
    await db.db.query("UPDATE bookings SET no_show_fee_pct = 0 WHERE id = $1", [card_id])
    out_id, out_player = await _book_as(parent, session_id, "Leo", 2017)
    await db.db.query("UPDATE bookings SET payment_status = 'paid_external', pay_method = 'venmo', no_show_fee_pct = 50 WHERE id = $1", [out_id])
    purchase_id = await _purchase(teacher["providerId"], parent["userId"])
    pre_id, pre_player = await _book_as(parent, session_id, "Mia", 2015)
    await db.db.query("UPDATE bookings SET payment_status = 'credit', package_purchase_id = $2, no_show_fee_pct = 0 WHERE id = $1", [pre_id, purchase_id])
    await _start(session_id)
    first = await preview_svc.session_attendance_facts(db.db, teacher["providerId"], session_id)
    await came_svc.everyone_came_to_session(teacher["providerId"], session_id, [card_player, out_player, pre_player], first["version"])
    await db.db.query("UPDATE payments SET refunded_cents = 3000, fee_refunded_cents = 121 WHERE booking_id = $1", [card_id])
    await db.db.query("UPDATE refunds_due SET sent_at = now() WHERE booking_id = $1", [out_id])
    second = await preview_svc.session_attendance_facts(db.db, teacher["providerId"], session_id)
    with pytest.raises(AppError) as card_failed:
        await came_svc.everyone_came_to_session(teacher["providerId"], session_id, [out_player, pre_player], second["version"])
    assert card_failed.value.reason == "money_returned"
    assert str(card_failed.value) == "$31.21 already went back to Rosa’s card."
    with pytest.raises(AppError) as out_failed:
        await came_svc.everyone_came_to_session(teacher["providerId"], session_id, [card_player, pre_player], second["version"])
    assert str(out_failed.value) == "You already sent $15 back."
    with pytest.raises(AppError) as pre_failed:
        await came_svc.everyone_came_to_session(teacher["providerId"], session_id, [card_player, out_player], second["version"])
    assert str(pre_failed.value) == "The lesson already went back to Rosa."
    assert await _status(card_id) == ("no_show", "refunded")
    assert await _status(out_id) == ("no_show", "paid_external")
    assert await _status(pre_id) == ("no_show", "refunded")


async def test_absent_again_never_refunds_twice(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    parent = await world.player("Rosa Diaz")
    session_id = await _lesson(teacher, "Absent twice")
    booking_id, player_id = await _book_as(parent, session_id, "Noah", 2016)
    await _pay_card(booking_id, teacher["providerId"], parent["userId"])
    await db.db.query("UPDATE bookings SET no_show_fee_pct = 50 WHERE id = $1", [booking_id])
    await _start(session_id)
    first = await preview_svc.session_attendance_facts(db.db, teacher["providerId"], session_id)
    await came_svc.everyone_came_to_session(teacher["providerId"], session_id, [player_id], first["version"])
    assert await _requested(booking_id) == 1500
    second = await preview_svc.session_attendance_facts(db.db, teacher["providerId"], session_id)
    await came_svc.everyone_came_to_session(teacher["providerId"], session_id, [], second["version"])
    assert await _requested(booking_id) == 0
    third = await preview_svc.session_attendance_facts(db.db, teacher["providerId"], session_id)
    await came_svc.everyone_came_to_session(teacher["providerId"], session_id, [player_id], third["version"])
    assert await _requested(booking_id) == 1500


async def test_save_after_the_worker_finished(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    parent = await world.player("Rosa Diaz")
    session_id = await _lesson(teacher, "Worker done")
    booking_id, _ = await _book_as(parent, session_id, "Noah", 2016)
    await db.db.query("UPDATE bookings SET payment_status = 'due', pay_method = 'venmo', card_timing = NULL WHERE id = $1", [booking_id])
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '4 hours', ends_at = now() - interval '3 hours' WHERE id = $1", [session_id])
    await complete_sessions(db.db)
    assert await _status(booking_id) == ("attended", "due")
    facts = await preview_svc.session_attendance_facts(db.db, teacher["providerId"], session_id)
    done = await came_svc.everyone_came_to_session(teacher["providerId"], session_id, [], facts["version"])
    assert (done["marked"], done["saved"]) == (0, 0)


async def test_camp_day_save_marks_present_and_absent(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    parent = await world.player("Rosa Diaz")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    camp = await world.camp(teacher, audience="all")
    [day] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id LIMIT 1", [camp["event"]["id"]])
    day_id = day["id"]
    came = await world.junior(parent, "Noah", 2016)
    left = await world.junior(parent, "Leo", 2017)
    for junior in (came, left):
        await register_family(
            db.db,
            parent,
            camp["event"]["id"],
            NewRegistration(player_id=junior["id"], option_id=camp["options"][0]["id"], photo_consent=True),
            junior["id"],
            None,
        )
    await db.db.query("UPDATE event_days SET starts_at = now() - interval '1 hour', ends_at = now() + interval '1 hour' WHERE id = $1", [day_id])
    event = {"id": camp["event"]["id"]}
    facts = await preview_svc.day_attendance_facts(db.db, camp["event"]["id"], day_id)
    assert [p["ifAbsent"] for p in facts["players"]] == [None, None]
    done = await came_svc.everyone_came_to_day(event, day_id, teacher["userId"], [left["id"]], facts["version"])
    assert (done["marked"], done["saved"]) == (1, 2)
    marks = await db.db.query("SELECT status FROM event_attendance WHERE event_day_id = $1 ORDER BY registration_id", [day_id])
    assert sorted(m["status"] for m in marks) == ["absent", "present"]
    with pytest.raises(AppError) as stale:
        await came_svc.everyone_came_to_day(event, day_id, teacher["userId"], [], facts["version"])
    assert stale.value.reason == "stale_version"


async def test_family_hears_what_comes_back(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    parent = await world.player("Rosa Diaz")
    session_id = await _lesson(teacher, "Family words")
    card_id, _ = await _book_as(parent, session_id, "Noah", 2016)
    await _pay_card(card_id, teacher["providerId"], parent["userId"])
    await db.db.query("UPDATE bookings SET no_show_fee_pct = 0 WHERE id = $1", [card_id])
    purchase_id = await _purchase(teacher["providerId"], parent["userId"])
    pre_id, _ = await _book_as(parent, session_id, "Mia", 2015)
    await db.db.query("UPDATE bookings SET payment_status = 'credit', package_purchase_id = $2, no_show_fee_pct = 0 WHERE id = $1", [pre_id, purchase_id])
    rep_id, _ = await _book_as(parent, session_id, "Leo", 2017)
    await db.db.query(
        "UPDATE bookings SET payment_status = 'due', pay_method = 'venmo', sent_method = 'venmo', sent_at = now(), sent_cents = 3000,"
        " no_show_fee_pct = 50 WHERE id = $1",
        [rep_id],
    )
    out_id, _ = await _book_as(parent, session_id, "Zoe", 2014)
    await db.db.query("UPDATE bookings SET payment_status = 'paid_external', pay_method = 'venmo', no_show_fee_pct = 50 WHERE id = $1", [out_id])
    await _start(session_id)
    for booking_id in (card_id, pre_id, rep_id, out_id):
        await mark_attendance(db.db, teacher["providerId"], booking_id, "no_show")
    assert "No fee this time. $31.21 goes back to your card ($30 + $1.21 card fee)." in await _notice("booking.no_show", card_id)
    assert "No fee this time. The prepaid lesson is back · 6 left." in await _notice("booking.no_show", pre_id)
    assert "No-show fee: $15. If Alex got the $30, $15 comes back by Venmo." in await _notice("booking.no_show", rep_id)
    assert sends_back_text("Alex Rivera", 1500, "venmo") in await _notice("booking.no_show", out_id)


async def test_correction_refuses_an_answered_payment_check(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    parent = await world.player("Rosa Diaz")
    session_id = await _lesson(teacher, "Fix answered check")
    booking_id, player_id = await _book_as(parent, session_id, "Noah", 2016)
    await db.db.query(
        "UPDATE bookings SET payment_status = 'due', pay_method = 'venmo', sent_method = 'venmo', sent_at = now(), sent_cents = 3000,"
        " no_show_fee_pct = 50 WHERE id = $1",
        [booking_id],
    )
    await _start(session_id)
    first = await preview_svc.session_attendance_facts(db.db, teacher["providerId"], session_id)
    await came_svc.everyone_came_to_session(teacher["providerId"], session_id, [player_id], first["version"])
    await db.db.query("UPDATE claim_checks SET answered_at = now() WHERE booking_id = $1", [booking_id])
    second = await preview_svc.session_attendance_facts(db.db, teacher["providerId"], session_id)
    with pytest.raises(AppError) as failed:
        await came_svc.everyone_came_to_session(teacher["providerId"], session_id, [], second["version"])
    assert failed.value.reason == "money_returned"
    assert str(failed.value) == "You already answered whether Rosa’s $30 arrived, so this can’t be changed any more."
    assert await _status(booking_id) == ("no_show", "paid_external")


async def test_correction_restores_an_unanswered_report(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    parent = await world.player("Rosa Diaz")
    session_id = await _lesson(teacher, "Fix report")
    booking_id, player_id = await _book_as(parent, session_id, "Noah", 2016)
    await db.db.query(
        "UPDATE bookings SET payment_status = 'due', pay_method = 'venmo', sent_method = 'venmo', sent_at = now(), sent_cents = 3000,"
        " no_show_fee_pct = 50 WHERE id = $1",
        [booking_id],
    )
    await _start(session_id)
    first = await preview_svc.session_attendance_facts(db.db, teacher["providerId"], session_id)
    await came_svc.everyone_came_to_session(teacher["providerId"], session_id, [player_id], first["version"])
    [wiped] = await db.db.query("SELECT sent_cents AS c FROM bookings WHERE id = $1", [booking_id])
    assert wiped["c"] is None
    second = await preview_svc.session_attendance_facts(db.db, teacher["providerId"], session_id)
    await came_svc.everyone_came_to_session(teacher["providerId"], session_id, [], second["version"])
    [back] = await db.db.query("SELECT sent_method AS m, sent_cents AS c, payment_status AS payment FROM bookings WHERE id = $1", [booking_id])
    assert (back["m"], back["c"], back["payment"]) == ("venmo", 3000, "due")
    [checks] = await db.db.query("SELECT count(*)::int AS n FROM claim_checks WHERE booking_id = $1", [booking_id])
    assert checks["n"] == 0


async def test_no_show_card_after_leaves_a_bill_and_charges_nothing(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    parent = await world.player("Rosa Diaz")
    session_id = await _lesson(teacher, "Bill kept fee")
    booking_id, _ = await _book_as(parent, session_id, "Noah", 2016)
    await db.db.query(
        "UPDATE bookings SET status = 'confirmed', payment_status = 'due', pay_method = 'card', card_timing = 'after_session',"
        " no_show_fee_pct = 50 WHERE id = $1",
        [booking_id],
    )
    await _start(session_id)
    await mark_attendance(db.db, teacher["providerId"], booking_id, "no_show")
    [row] = await db.db.query("SELECT status, payment_status AS payment, balance_due_cents AS balance FROM bookings WHERE id = $1", [booking_id])
    assert (row["status"], row["payment"], row["balance"]) == ("no_show", "due", 1500)
    [n] = await db.db.query("SELECT count(*)::int AS n FROM payments WHERE booking_id = $1", [booking_id])
    assert n["n"] == 0
    await mark_attendance(db.db, teacher["providerId"], booking_id, "no_show")
    [again] = await db.db.query("SELECT balance_due_cents AS balance FROM bookings WHERE id = $1", [booking_id])
    assert again["balance"] == 1500
    [n] = await db.db.query("SELECT count(*)::int AS n FROM payments WHERE booking_id = $1", [booking_id])
    assert n["n"] == 0
    await mark_attendance(db.db, teacher["providerId"], booking_id, "attended")
    [fixed] = await db.db.query("SELECT status, payment_status AS payment, balance_due_cents AS balance FROM bookings WHERE id = $1", [booking_id])
    assert (fixed["status"], fixed["payment"], fixed["balance"]) == ("attended", "failed", 3000), "no card is saved, so the family is asked for one"


async def test_no_show_card_due_leaves_a_bill(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    parent = await world.player("Rosa Diaz")
    session_id = await _lesson(teacher, "Card due bill")
    booking_id, _ = await _book_as(parent, session_id, "Noah", 2016)
    await db.db.query(
        "UPDATE bookings SET status = 'confirmed', payment_status = 'due', pay_method = 'card', card_timing = 'at_booking', no_show_fee_pct = 50 WHERE id = $1",
        [booking_id],
    )
    await _start(session_id)
    await mark_attendance(db.db, teacher["providerId"], booking_id, "no_show")
    [row] = await db.db.query("SELECT status, payment_status AS payment, balance_due_cents AS balance FROM bookings WHERE id = $1", [booking_id])
    assert (row["status"], row["payment"], row["balance"]) == ("no_show", "due", 1500)
    [n] = await db.db.query("SELECT count(*)::int AS n FROM payments WHERE booking_id = $1", [booking_id])
    assert n["n"] == 0


async def test_save_says_how_many_came(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    parent = await world.player("Rosa Diaz")
    session_id = await _lesson(teacher, "Save message")
    await _book_as(parent, session_id, "Noah", 2016)
    _, absent_player = await _book_as(parent, session_id, "Leo", 2017)
    await db.db.query(
        "UPDATE bookings SET payment_status = 'paid_external', pay_method = 'venmo', no_show_fee_pct = 50 WHERE session_id = $1 AND player_name = 'Leo'",
        [session_id],
    )
    await _start(session_id)
    facts = await preview_svc.session_attendance_facts(db.db, teacher["providerId"], session_id)
    done = await mark_everyone_came(db.db, teacher, session_id, None, None, [absent_player], facts["version"])
    assert done["message"] == "Saved attendance · 1 of 2 came. Open it in Done to change it."
    assert done["version"] == facts["version"]


async def test_save_message_for_all_came_and_past(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    parent = await world.player("Rosa Diaz")
    session_id = await _lesson(teacher, "Save message all")
    await _book_as(parent, session_id, "Noah", 2016)
    await _book_as(parent, session_id, "Leo", 2017)
    await _start(session_id)
    facts = await preview_svc.session_attendance_facts(db.db, teacher["providerId"], session_id)
    done = await mark_everyone_came(db.db, teacher, session_id, None, None, [], facts["version"])
    assert done["message"] == "Saved attendance · Everyone came. Open it in Done to change it."
    session_id = await _lesson(teacher, "Save message past")
    await _book_as(parent, session_id, "Mia", 2016)
    _, absent_player = await _book_as(parent, session_id, "Eli", 2017)
    await _start(session_id)
    facts = await preview_svc.session_attendance_facts(db.db, teacher["providerId"], session_id)
    past = await mark_everyone_came(db.db, teacher, session_id, None, None, [absent_player], facts["version"], True)
    assert past["message"] == "Saved attendance · 1 of 2 came"


async def test_correction_refuses_when_any_money_went_back(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    parent = await world.player("Rosa Diaz")
    session_id = await _lesson(teacher, "Fix overpay sent")
    booking_id, player_id = await _book_as(parent, session_id, "Noah", 2016)
    await _pay_card(booking_id, teacher["providerId"], parent["userId"])
    await db.db.query("UPDATE bookings SET no_show_fee_pct = 50 WHERE id = $1", [booking_id])
    await db.db.query(
        "INSERT INTO payments (id, provider_id, payer_user_id, purpose, booking_id, amount_cents, processing_fee_cents, mode, status,"
        " refund_requested_cents, refunded_cents, processor, idempotency_key)"
        " VALUES ($1, $2, $3, 'booking', $4, 3000, 0, 'checkout', 'succeeded', 3000, 3000, 'dev', $1)",
        [f"pay_over_{booking_id}", teacher["providerId"], parent["userId"], booking_id],
    )
    await _start(session_id)
    first = await preview_svc.session_attendance_facts(db.db, teacher["providerId"], session_id)
    await came_svc.everyone_came_to_session(teacher["providerId"], session_id, [player_id], first["version"])
    assert await _requested(booking_id) == 4500
    second = await preview_svc.session_attendance_facts(db.db, teacher["providerId"], session_id)
    with pytest.raises(AppError) as failed:
        await came_svc.everyone_came_to_session(teacher["providerId"], session_id, [], second["version"])
    assert failed.value.reason == "money_returned"
    assert str(failed.value) == "$30 already went back to Rosa’s card."
    assert await _requested(booking_id) == 4500


async def test_correction_refuses_a_refund_from_before_the_ledger(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    parent = await world.player("Rosa Diaz")
    session_id = await _lesson(teacher, "Fix pre ledger")
    booking_id, player_id = await _book_as(parent, session_id, "Noah", 2016)
    await _pay_card(booking_id, teacher["providerId"], parent["userId"])
    await db.db.query("UPDATE bookings SET no_show_fee_pct = 0 WHERE id = $1", [booking_id])
    await _start(session_id)
    first = await preview_svc.session_attendance_facts(db.db, teacher["providerId"], session_id)
    await came_svc.everyone_came_to_session(teacher["providerId"], session_id, [player_id], first["version"])
    await db.db.query("DELETE FROM booking_no_show_refunds WHERE booking_id = $1", [booking_id])
    await db.db.query("UPDATE payments SET refunded_cents = 3000, fee_refunded_cents = 121 WHERE booking_id = $1", [booking_id])
    second = await preview_svc.session_attendance_facts(db.db, teacher["providerId"], session_id)
    with pytest.raises(AppError) as failed:
        await came_svc.everyone_came_to_session(teacher["providerId"], session_id, [], second["version"])
    assert str(failed.value) == "$31.21 already went back to Rosa’s card."


async def test_correction_refuses_a_refund_without_a_ledger_row(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    parent = await world.player("Rosa Diaz")
    session_id = await _lesson(teacher, "Fix ledgerless pending")
    booking_id, player_id = await _book_as(parent, session_id, "Noah", 2016)
    await _pay_card(booking_id, teacher["providerId"], parent["userId"])
    await db.db.query("UPDATE bookings SET no_show_fee_pct = 50 WHERE id = $1", [booking_id])
    await _start(session_id)
    first = await preview_svc.session_attendance_facts(db.db, teacher["providerId"], session_id)
    await came_svc.everyone_came_to_session(teacher["providerId"], session_id, [player_id], first["version"])
    await db.db.query("DELETE FROM booking_no_show_refunds WHERE booking_id = $1", [booking_id])
    second = await preview_svc.session_attendance_facts(db.db, teacher["providerId"], session_id)
    with pytest.raises(AppError) as failed:
        await came_svc.everyone_came_to_session(teacher["providerId"], session_id, [], second["version"])
    assert failed.value.reason == "money_returned"
    assert str(failed.value) == "The $15 is already on its way back to Rosa’s card, so this can’t be changed any more."
    assert await _requested(booking_id) == 1500
    assert (await _status(booking_id))[0] == "no_show"
