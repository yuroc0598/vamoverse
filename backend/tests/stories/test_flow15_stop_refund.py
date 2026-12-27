from datetime import timedelta
from typing import Any

import pytest

from app.core import clock, db
from app.domains.bookings.schemas import NewBooking
from app.domains.bookings.service import booking as booking_svc
from app.domains.bookings.service import checkout as booking_checkout_svc
from app.domains.events.schemas import NewEvent
from app.domains.events.service import checkout as checkout_svc
from app.domains.events.service import family as family_svc
from app.domains.events.service import host_events as host_events_svc
from app.domains.events.service.withdrawals import cancel_registration
from app.domains.events.signup_schemas import NewRegistration
from app.domains.payments.service.processor import get_processor
from app.domains.payments.service.stopped import payment_stopped_for
from app.domains.settlement.service.settlement import apply_processor_event
from tests import world

CARD = {"id": "pm_flow15_4242", "brand": "visa", "last4": "4242"}


async def _coach() -> dict:
    coach = await world.coach()
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = 'acct_flow15' WHERE id = $1",
        [coach["providerId"]],
    )
    return coach


async def _camp(coach: dict, **over: Any) -> dict:
    data: dict[str, Any] = {
        "kind": "camp",
        "title": "Junior Camp",
        "audience": "all",
        "locationName": "Central Park Courts",
        "capacity": 20,
        "schedule": {"startDate": world.in_days(9), "endDate": world.in_days(11), "startTime": "09:00", "endTime": "12:00"},
        "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
        "methods": ["card"],
        "options": [{"label": "Whole camp", "priceCents": 25500}],
    }
    data.update(over)
    detail = await host_events_svc.create_event(db.db, coach["providerId"], coach, NewEvent.model_validate(data))
    await host_events_svc.publish_event(db.db, coach, detail["event"]["id"])
    return detail


async def _spy(monkeypatch: pytest.MonkeyPatch) -> None:
    proc = await get_processor()

    async def _capture(payment_intent_id: str, payment_id: str) -> None:
        return None

    async def _release(payment_intent_id: str, payment_id: str) -> None:
        return None

    monkeypatch.setattr(proc, "capture_payment", _capture)
    monkeypatch.setattr(proc, "release_payment", _release)


async def _settle(database: db.Db, payment_id: str, tag: str, session_id: str | None = None) -> None:
    event: dict[str, Any] = {"type": "checkout.completed", "paymentId": payment_id, "paymentIntentId": f"pi_dev_{tag}", "card": CARD}
    if session_id:
        event["sessionId"] = session_id
    assert await apply_processor_event(database, f"evt_{tag}", event, "dev") == "processed"


async def test_flow15_stop_names_the_new_refund_then_cancel_pays_it(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    coach = await _coach()
    detail = await _camp(coach)
    parent = await world.player("Dave Flow")
    junior = await world.junior(parent, "Noah Flow", 2015)
    placed = await family_svc.register_family(
        database,
        parent,
        detail["event"]["id"],
        NewRegistration.model_validate({"option_id": detail["options"][0]["id"], "player_id": junior["id"], "photoConsent": True, "method": "card"}),
        "req_flow15",
        None,
    )
    assert placed["checkoutUrl"]
    reg_id = placed["registration"]["id"]
    [first] = await db.db.query("SELECT id, checkout_session_id FROM payments WHERE registration_id = $1", [reg_id])
    await db.db.query("UPDATE event_registrations SET hold_expires_at = now() + interval '30 days' WHERE id = $1", [reg_id])
    clock.pin(clock.now() + timedelta(days=3))
    await _spy(monkeypatch)
    await _settle(database, first["id"], "flow15_first", first["checkout_session_id"])
    assert (await db.db.query("SELECT status FROM payments WHERE id = $1", [first["id"]]))[0]["status"] == "canceled"
    stopped = await payment_stopped_for(database, "registration", reg_id, "held", "due")
    assert stopped is not None
    assert stopped["newRefundCents"] == 12750
    assert stopped["lines"] == [
        f"{stopped['lines'][0]}",
        "If you cancel now, $127.50 comes back, without the card fee.",
        "Nothing was booked or charged.",
    ]
    assert stopped["lines"][0].startswith("Free cancelling ended ")

    url2, _repriced = await checkout_svc.registration_checkout_url(database, reg_id)
    assert url2
    [second] = await db.db.query("SELECT id, checkout_session_id FROM payments WHERE registration_id = $1 AND status = 'pending'", [reg_id])
    await _settle(database, second["id"], "flow15_second", second["checkout_session_id"])
    [reg] = await db.db.query("SELECT status, payment_status FROM event_registrations WHERE id = $1", [reg_id])
    assert (reg["status"], reg["payment_status"]) == ("confirmed", "paid")
    outcome = await cancel_registration(database, reg_id)
    assert outcome["refundedCents"] == 12750 == stopped["newRefundCents"]


async def test_flow15_lesson_stop_names_its_late_refund(env: None, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    from tests.stories.conftest import business_at

    business_at("2026-12-03T16:59:00.000Z")
    teacher = await world.coach()
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = 'acct_flow15l',"
        " cancel_window_hours = 24, late_cancel_fee_pct = 50 WHERE id = $1",
        [teacher["providerId"]],
    )
    parent = await world.player("Dave Lesson")
    junior = await world.junior(parent, "Maya Lesson", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    group = await world.lesson(teacher, kind="private", audience="all", capacity=1, priceCents=9000, methods=["card"], startDate="2026-12-04")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [group["offering"]["id"]])
    await db.db.query("UPDATE sessions SET starts_at = '2026-12-04T17:00:00Z', ends_at = '2026-12-04T18:00:00Z' WHERE id = $1", [session["id"]])
    done = await booking_svc.book(
        db.db, parent, NewBooking.model_validate({"sessionId": session["id"], "playerIds": [junior["id"]], "method": "card"}), "ord_flow15l"
    )
    booking_id = done["booking"]["id"]
    await booking_checkout_svc.booking_checkout_url(db.db, booking_id)
    [payment] = await db.db.query("SELECT id FROM payments WHERE booking_id = $1", [booking_id])
    business_at("2026-12-03T17:01:00.000Z")
    await _spy(monkeypatch)
    await _settle(database, payment["id"], "flow15_lesson")
    assert (await db.db.query("SELECT status FROM payments WHERE id = $1", [payment["id"]]))[0]["status"] == "canceled"
    [b] = await database.query("SELECT status, payment_status AS ps FROM bookings WHERE id = $1", [booking_id])
    stopped = await payment_stopped_for(database, "booking", booking_id, b["status"], b["ps"])
    assert stopped is not None
    assert stopped["lines"][1] == "If you cancel now, $45 comes back, without the card fee."
    again = await payment_stopped_for(database, "booking", booking_id, b["status"], b["ps"])
    assert again is not None and again["lines"] == stopped["lines"]


async def test_flow279_two_children_same_day_sum_refund(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    coach = await _coach()
    detail = await _camp(coach, options=[{"label": "Whole camp", "priceCents": 15000}])
    parent = await world.player("Dave Flow")
    noah = await world.junior(parent, "Noah Flow", 2015)
    leo = await world.junior(parent, "Leo Flow", 2016)
    placed = await family_svc.register_family(
        database,
        parent,
        detail["event"]["id"],
        NewRegistration.model_validate(
            {
                "entries": [
                    {"playerId": noah["id"], "optionId": detail["options"][0]["id"]},
                    {"playerId": leo["id"], "optionId": detail["options"][0]["id"]},
                ],
                "photoConsent": True,
                "method": "card",
            }
        ),
        "req_flow279",
        None,
    )
    assert placed["checkoutUrl"]
    regs = await db.db.query("SELECT id FROM event_registrations WHERE event_id = $1 ORDER BY player_name", [detail["event"]["id"]])
    [first] = await db.db.query("SELECT id, checkout_session_id FROM payments WHERE registration_id = $1", [regs[0]["id"]])
    await db.db.query("UPDATE event_registrations SET hold_expires_at = now() + interval '30 days' WHERE event_id = $1", [detail["event"]["id"]])
    clock.pin(clock.now() + timedelta(days=3))
    await _spy(monkeypatch)
    await _settle(database, first["id"], "flow279_first", first["checkout_session_id"])
    assert (await db.db.query("SELECT status FROM payments WHERE id = $1", [first["id"]]))[0]["status"] == "canceled"
    stopped = await payment_stopped_for(database, "registration", regs[0]["id"], "held", "due")
    assert stopped is not None
    assert stopped["newRefundCents"] == 15000
    assert stopped["lines"][1] == "If you cancel now, $150 comes back, without the card fee."
    assert stopped["lines"][0].startswith("Free cancelling ended ")
    assert stopped["lines"][-1] == "Nothing was booked or charged."


async def test_flow279_days_one_ended_names_the_child(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    teacher = await world.coach("Weekly Wendy")
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = 'acct_flow279d',"
        " cancel_window_hours = 24, late_cancel_fee_pct = 50 WHERE id = $1",
        [teacher["providerId"]],
    )
    group = await world.lesson(
        teacher,
        kind="private",
        audience="all",
        capacity=1,
        priceCents=9000,
        methods=["card"],
        startDate=world.in_days(2),
        repeat_weekdays=sorted({world.weekday_in(2), world.weekday_in(9)}),
        end_date=world.in_days(9),
    )
    rows = await db.db.query("SELECT id, starts_at FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [group["offering"]["id"]])
    assert len(rows) == 2
    parent = await world.player("Dave Weekly")
    junior = await world.junior(parent, "Noah Weekly", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    made = await booking_svc.book(
        db.db,
        parent,
        NewBooking.model_validate({"sessionId": rows[0]["id"], "playerIds": [junior["id"]], "method": "card", "repeat": {"untilDate": world.in_days(9)}}),
        "ord_flow279d",
    )
    assert len(made["bookings"]) == 2
    [payment] = await db.db.query(
        "SELECT id, checkout_session_id, booking_id FROM payments WHERE booking_id = ANY($1) AND status = 'pending'",
        [[b["id"] for b in made["bookings"]]],
    )
    from datetime import timedelta

    clock.pin(rows[0]["starts_at"] - timedelta(hours=12))
    await _spy(monkeypatch)
    await _settle(database, payment["id"], "flow279d_first", payment["checkout_session_id"])
    assert (await db.db.query("SELECT status FROM payments WHERE id = $1", [payment["id"]]))[0]["status"] == "canceled"
    [b] = await database.query("SELECT status, payment_status AS ps FROM bookings WHERE id = $1", [payment["booking_id"]])
    stopped = await payment_stopped_for(database, "booking", payment["booking_id"], b["status"], b["ps"])
    assert stopped is not None
    assert stopped["lines"][-1] == "Nothing was booked or charged."
    assert len(stopped["lines"]) == 4
    assert stopped["lines"][0].startswith("Free cancelling ended ") and stopped["lines"][0].endswith(" for Noah.")
    assert stopped["lines"][1] == "If you cancel now, $45 comes back for Noah."
    assert stopped["lines"][2].startswith("Free cancelling for Noah ends ")


async def test_flow281_weekly_series_names_each_day(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    teacher = await world.coach("Weekly Wendy")
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = 'acct_flow281',"
        " cancel_window_hours = 24, late_cancel_fee_pct = 50 WHERE id = $1",
        [teacher["providerId"]],
    )
    group = await world.lesson(
        teacher,
        kind="private",
        audience="all",
        capacity=1,
        priceCents=9000,
        methods=["card"],
        startDate=world.in_days(2),
        repeat_weekdays=sorted({world.weekday_in(2), world.weekday_in(9)}),
        end_date=world.in_days(9),
    )
    rows = await db.db.query("SELECT id, starts_at FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [group["offering"]["id"]])
    assert len(rows) == 2
    parent = await world.player("Dave Weekly")
    junior = await world.junior(parent, "Noah Weekly", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    made = await booking_svc.book(
        db.db,
        parent,
        NewBooking.model_validate({"sessionId": rows[0]["id"], "playerIds": [junior["id"]], "method": "card", "repeat": {"untilDate": world.in_days(9)}}),
        "ord_flow281",
    )
    assert len(made["bookings"]) == 2
    [payment] = await db.db.query(
        "SELECT id, checkout_session_id, booking_id FROM payments WHERE booking_id = ANY($1) AND status = 'pending'",
        [[b["id"] for b in made["bookings"]]],
    )
    from datetime import timedelta

    clock.pin(rows[1]["starts_at"] - timedelta(hours=12))
    await _spy(monkeypatch)
    await _settle(database, payment["id"], "flow281_first", payment["checkout_session_id"])
    assert (await db.db.query("SELECT status FROM payments WHERE id = $1", [payment["id"]]))[0]["status"] == "canceled"
    [b] = await database.query("SELECT status, payment_status AS ps FROM bookings WHERE id = $1", [payment["booking_id"]])
    stopped = await payment_stopped_for(database, "booking", payment["booking_id"], b["status"], b["ps"])
    assert stopped is not None
    assert stopped["lines"][-1] == "Nothing was booked or charged."
    firsts = [line for line in stopped["lines"] if line.startswith("Free cancelling ended ")]
    assert len(firsts) == 2 and all(line.endswith(" for Noah.") for line in firsts)
    assert "If you cancel now, nothing comes back for Noah." in stopped["lines"]
    assert "If you cancel now, $45 comes back for Noah." in stopped["lines"]
