from __future__ import annotations

from typing import Any

from app.core import db
from app.domains.events.schemas import CancelReason
from app.domains.events.service import host_days
from app.domains.payments.service.claims_list import read_claims
from app.domains.payments.service.ledger import money_ledger
from app.domains.payments.service.order_status import pending_groups
from app.domains.payments.service.to_pay import to_pay_read
from tests import world


async def _shared_reported_camp(database: db.Db) -> tuple[Any, Any, Any]:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alexr' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Lee")
    noah = await world.junior(parent, "Noah", 2016)
    leo = await world.junior(parent, "Leo", 2018)
    camp = await world.camp(
        teacher,
        title="Shared Camp",
        audience="all",
        methods=["venmo"],
        schedule={"startDate": world.in_days(2), "endDate": world.in_days(3), "startTime": "09:00", "endTime": "12:00"},
        options=[{"label": "Whole camp", "priceCents": 7500}],
    )
    event_id = camp["event"]["id"]
    await world.registered(parent, camp, playerId=noah["id"])
    await world.registered(parent, camp, playerId=leo["id"])
    await db.db.query(
        "INSERT INTO orders (id, payer_user_id, provider_id, kind, request_id) VALUES ('ord_shared_report', $1, $2, 'event', 'request_shared_report')",
        [parent["userId"], teacher["providerId"]],
    )
    await db.db.query(
        "UPDATE event_registrations SET order_id = 'ord_shared_report', payment_status = 'due', pay_method = 'venmo',"
        " sent_method = 'venmo', sent_at = now(), sent_cents = 7500 WHERE event_id = $1",
        [event_id],
    )
    return teacher, parent, event_id


async def _coach_pending_money(db: db.Db, teacher: Any) -> list:
    result = await pending_groups(db, {"userId": teacher["userId"], "providerId": teacher["providerId"]}, None, early=True)
    return [m for g in result["groups"] for m in g["members"] if m["kind"] == "registration"]


async def test_shared_camp_report_survives_day_cancels(database: db.Db) -> None:
    teacher, parent, event_id = await _shared_reported_camp(database)
    assert teacher["providerId"] is not None
    days = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    assert len(days) == 2
    await host_days.cancel_event_day(db.db, teacher, event_id, days[0]["id"], CancelReason(reason="Sick"))
    members = await _coach_pending_money(db.db, teacher)
    assert sum(m["sentCents"] or 0 for m in members) == 15000
    assert sum(m["baseCents"] for m in members) == 7500
    assert sorted(m["player"] for m in members) == ["Leo Lee", "Noah Lee"]
    assert all(len(m["billedDays"] or []) == 2 for m in members)
    claims = await read_claims(db.db, teacher["providerId"])
    assert sum(r["amountCents"] for r in (claims or {}).get("rows") or []) == 15000
    pay = await to_pay_read(db.db, parent["userId"])
    items = (pay.get("toPay") or {}).get("items") or []
    assert len(items) == 1 and items[0]["reported"] and items[0]["amountText"] == "$150"
    await host_days.cancel_event_day(db.db, teacher, event_id, days[1]["id"], CancelReason(reason="Sick"))
    members = await _coach_pending_money(db.db, teacher)
    assert sum(m["sentCents"] or 0 for m in members) == 15000
    assert sum(m["baseCents"] for m in members) == 0
    assert sorted(m["player"] for m in members) == ["Leo Lee", "Noah Lee"]
    assert all(len(m["billedDays"] or []) == 2 for m in members)
    claims = await read_claims(db.db, teacher["providerId"])
    assert sum(r["amountCents"] for r in (claims or {}).get("rows") or []) == 15000
    pay = await to_pay_read(db.db, parent["userId"])
    items = (pay.get("toPay") or {}).get("items") or []
    assert len(items) == 1 and items[0]["reported"] and items[0]["amountText"] == "$150"


async def _pending_actions(db: db.Db, teacher: Any) -> list:
    result = await pending_groups(db, {"userId": teacher["userId"], "providerId": teacher["providerId"]}, None, early=True)
    return [a for g in result["groups"] for a in g["actions"]]


async def test_shared_report_answers_and_send_backs(database: db.Db) -> None:
    from app.domains.payments.service.claim_checks import answer_claim

    teacher, parent, event_id = await _shared_reported_camp(database)
    assert teacher["providerId"] is not None
    days = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    await host_days.cancel_event_day(db.db, teacher, event_id, days[0]["id"], CancelReason(reason="Sick"))
    book = await money_ledger(db.db, teacher)
    assert [(r["amountCents"], r["label"]) for r in book["pending"]] == [(15000, "Dave says they paid $150")]
    actions = await _pending_actions(db.db, teacher)
    got = [a for a in actions if a["key"] == "gotIt"]
    assert len(got) == 1 and got[0]["command"] == "money.claimAnswer"
    assert got[0]["confirm"] is not None and got[0]["confirm"].startswith("Received $150 from Dave")
    assert got[0]["confirm"] is not None and "Part of it was cancelled, so $75 has to go back next." in got[0]["confirm"]
    assert [a for a in actions if a["key"] == "notReceived"]
    await host_days.cancel_event_day(db.db, teacher, event_id, days[1]["id"], CancelReason(reason="Sick"))
    book = await money_ledger(db.db, teacher)
    assert [(r["amountCents"], r["label"]) for r in book["pending"]] == [(15000, "Dave says they paid $150")]
    actions = await _pending_actions(db.db, teacher)
    [got] = [a for a in actions if a["key"] == "gotIt"]
    assert (got["confirm"] or "").startswith("Received $150 from Dave")
    assert "The booking was cancelled, so $150 has to go back next." in (got["confirm"] or "")
    seen = await answer_claim(db.db, teacher["providerId"], None, "ord_shared_report", None, None, True)
    assert "$150" in seen["message"]
    dues = await db.db.query("SELECT amount_cents FROM refunds_due WHERE provider_id = $1 ORDER BY amount_cents, id", [teacher["providerId"]])
    assert [d["amount_cents"] for d in dues] == [3750, 3750, 3750, 3750]
    receipts = await db.db.query("SELECT amount_cents FROM outside_receipts WHERE provider_id = $1 ORDER BY amount_cents, id", [teacher["providerId"]])
    assert [r["amount_cents"] for r in receipts] == [7500, 7500]
    members = await _coach_pending_money(db.db, teacher)
    assert not [m for m in members if m["state"] == "sent"]
    claims = await read_claims(db.db, teacher["providerId"])
    assert not ((claims or {}).get("rows") or [])
    pay = await to_pay_read(db.db, parent["userId"])
    assert not ((pay.get("toPay") or {}).get("items") or [])


async def test_shared_report_deny_sends_nothing_back(database: db.Db) -> None:
    from app.domains.payments.service.claim_checks import answer_claim, claim_state_for

    teacher, parent, event_id = await _shared_reported_camp(database)
    assert teacher["providerId"] is not None
    days = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    await host_days.cancel_event_day(db.db, teacher, event_id, days[0]["id"], CancelReason(reason="Sick"))
    await host_days.cancel_event_day(db.db, teacher, event_id, days[1]["id"], CancelReason(reason="Sick"))
    seen = await answer_claim(db.db, teacher["providerId"], None, "ord_shared_report", None, None, False)
    assert "nothing to send back" in seen["message"]
    dues = await db.db.query("SELECT id FROM refunds_due WHERE provider_id = $1", [teacher["providerId"]])
    assert not dues
    receipts = await db.db.query("SELECT id FROM outside_receipts WHERE provider_id = $1", [teacher["providerId"]])
    assert not receipts
    regs = await db.db.query("SELECT not_received_at, sent_at FROM event_registrations WHERE event_id = $1", [event_id])
    assert all(r["not_received_at"] is not None and r["sent_at"] is None for r in regs)
    [reg_id] = await db.db.query("SELECT id FROM event_registrations WHERE event_id = $1 ORDER BY created_at, id LIMIT 1", [event_id])
    state = await claim_state_for(db.db, {"registrationId": reg_id["id"]})
    assert state is not None and "nothing to send back" in state["text"]
    pay = await to_pay_read(db.db, parent["userId"])
    assert not ((pay.get("toPay") or {}).get("items") or [])


async def _shared_reported_lesson(database: db.Db) -> tuple[Any, Any, Any]:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alexr' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Lee")
    noah = await world.junior(parent, "Noah", 2016)
    leo = await world.junior(parent, "Leo", 2018)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], leo["id"]]])
    lesson = await world.lesson(teacher, audience="all", capacity=8, title="Shared clinic", priceCents=3000, methods=["venmo"], startDate=world.in_days(2))
    [srow] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    a = await world.booked(parent, srow["id"], playerIds=[noah["id"]])
    b = await world.booked(parent, srow["id"], playerIds=[leo["id"]])
    await db.db.query(
        "INSERT INTO orders (id, payer_user_id, provider_id, kind, request_id) VALUES ('ord_shared_lesson', $1, $2, 'booking', 'request_shared_lesson')",
        [parent["userId"], teacher["providerId"]],
    )
    await db.db.query(
        "UPDATE bookings SET order_id = 'ord_shared_lesson', payment_status = 'due', pay_method = 'venmo',"
        " sent_method = 'venmo', sent_at = now(), sent_cents = 3000 WHERE id = ANY($1)",
        [[a["booking"]["id"], b["booking"]["id"]]],
    )
    return teacher, parent, [a["booking"]["id"], b["booking"]["id"]]


async def _coach_pending_bookings(db: db.Db, teacher: Any) -> list:
    result = await pending_groups(db, {"userId": teacher["userId"], "providerId": teacher["providerId"]}, None, early=True)
    return [m for g in result["groups"] for m in g["members"] if m["kind"] == "booking"]


async def test_shared_report_survives_whole_camp_cancel(database: db.Db) -> None:
    from app.domains.events.service import host_events
    from app.domains.payments.service.claim_checks import answer_claim

    teacher, parent, event_id = await _shared_reported_camp(database)
    assert teacher["providerId"] is not None
    await host_events.cancel_event(db.db, teacher, event_id, CancelReason(reason="Weather"))
    members = await _coach_pending_money(db.db, teacher)
    assert sum(m["sentCents"] or 0 for m in members) == 15000
    assert all(len(m["billedDays"] or []) == 2 for m in members)
    claims = await read_claims(db.db, teacher["providerId"])
    assert sum(r["amountCents"] for r in (claims or {}).get("rows") or []) == 15000
    pay = await to_pay_read(db.db, parent["userId"])
    items = (pay.get("toPay") or {}).get("items") or []
    assert len(items) == 1 and items[0]["reported"] and items[0]["amountText"] == "$150"
    await answer_claim(db.db, teacher["providerId"], None, "ord_shared_report", None, None, True)
    dues = await db.db.query("SELECT amount_cents FROM refunds_due WHERE provider_id = $1 ORDER BY amount_cents, id", [teacher["providerId"]])
    assert [d["amount_cents"] for d in dues] == [3750, 3750, 3750, 3750]
    receipts = await db.db.query("SELECT amount_cents FROM outside_receipts WHERE provider_id = $1 ORDER BY amount_cents, id", [teacher["providerId"]])
    assert [r["amount_cents"] for r in receipts] == [7500, 7500]


async def test_shared_lesson_report_survives_booking_cancels(database: db.Db) -> None:
    from app.domains.bookings.service import cancelling
    from app.domains.payments.service.claim_checks import answer_claim

    teacher, parent, booking_ids = await _shared_reported_lesson(database)
    assert teacher["providerId"] is not None
    for booking_id in booking_ids:
        await cancelling.cancel_booking(db.db, booking_id, by_provider=True, quiet=True)
    members = await _coach_pending_bookings(db.db, teacher)
    assert sum(m["sentCents"] or 0 for m in members) == 6000
    claims = await read_claims(db.db, teacher["providerId"])
    assert sum(r["amountCents"] for r in (claims or {}).get("rows") or []) == 6000
    pay = await to_pay_read(db.db, parent["userId"])
    items = (pay.get("toPay") or {}).get("items") or []
    assert len(items) == 1 and items[0]["reported"] and items[0]["amountText"] == "$60"
    actions = await _pending_actions(db.db, teacher)
    [got] = [a for a in actions if a["key"] == "gotIt"]
    assert (got["confirm"] or "").startswith("Received $60 from Dave")
    assert got["command"] == "money.claimAnswer"
    assert "The booking was cancelled, so $60 has to go back next." in (got["confirm"] or "")
    await answer_claim(db.db, teacher["providerId"], None, "ord_shared_lesson", None, None, True)
    dues = await db.db.query("SELECT amount_cents FROM refunds_due WHERE provider_id = $1 ORDER BY amount_cents, id", [teacher["providerId"]])
    assert [d["amount_cents"] for d in dues] == [3000, 3000]
    receipts = await db.db.query("SELECT amount_cents FROM outside_receipts WHERE provider_id = $1 ORDER BY amount_cents, id", [teacher["providerId"]])
    assert [r["amount_cents"] for r in receipts] == [3000, 3000]


async def _solo_reported_camp(database: db.Db) -> tuple[Any, Any, Any]:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alexr' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Lee")
    noah = await world.junior(parent, "Noah", 2016)
    camp = await world.camp(
        teacher,
        title="Solo Camp",
        audience="all",
        methods=["venmo"],
        schedule={"startDate": world.in_days(2), "endDate": world.in_days(3), "startTime": "09:00", "endTime": "12:00"},
        options=[{"label": "Whole camp", "priceCents": 7500}],
    )
    event_id = camp["event"]["id"]
    await world.registered(parent, camp, playerId=noah["id"])
    await db.db.query(
        "INSERT INTO orders (id, payer_user_id, provider_id, kind, request_id) VALUES ('ord_solo_report', $1, $2, 'event', 'request_solo_report')",
        [parent["userId"], teacher["providerId"]],
    )
    await db.db.query(
        "UPDATE event_registrations SET order_id = 'ord_solo_report', payment_status = 'due', pay_method = 'venmo',"
        " sent_method = 'venmo', sent_at = now(), sent_cents = 7500 WHERE event_id = $1",
        [event_id],
    )
    return teacher, parent, event_id


async def test_whole_signup_cancel_keeps_report(database: db.Db) -> None:
    from app.domains.events.service import host
    from app.domains.payments.service.claim_checks import answer_claim

    teacher, parent, event_id = await _solo_reported_camp(database)
    assert teacher["providerId"] is not None
    [reg] = await db.db.query("SELECT id FROM event_registrations WHERE event_id = $1", [event_id])
    await host.remove_signup(db.db, teacher, reg["id"], "full")
    members = await _coach_pending_money(db.db, teacher)
    assert sum(m["sentCents"] or 0 for m in members) == 7500
    claims = await read_claims(db.db, teacher["providerId"])
    assert sum(r["amountCents"] for r in (claims or {}).get("rows") or []) == 7500
    pay = await to_pay_read(db.db, parent["userId"])
    items = (pay.get("toPay") or {}).get("items") or []
    assert len(items) == 1 and items[0]["reported"] and items[0]["amountText"] == "$75"
    actions = await _pending_actions(db.db, teacher)
    [got] = [a for a in actions if a["key"] == "gotIt"]
    assert (got["confirm"] or "").startswith("Received $75 from Dave")
    assert got["command"] == "money.claimAnswer"
    assert "The booking was cancelled, so $75 has to go back next." in (got["confirm"] or "")
    await answer_claim(db.db, teacher["providerId"], None, None, None, reg["id"], True)
    dues = await db.db.query("SELECT amount_cents FROM refunds_due WHERE provider_id = $1 ORDER BY amount_cents, id", [teacher["providerId"]])
    assert [d["amount_cents"] for d in dues] == [7500]
    receipts = await db.db.query("SELECT amount_cents FROM outside_receipts WHERE provider_id = $1 ORDER BY amount_cents, id", [teacher["providerId"]])
    assert [r["amount_cents"] for r in receipts] == [7500]


async def test_one_child_of_two_cancelled_splits_answers(database: db.Db) -> None:
    from app.domains.events.service import host
    from app.domains.payments.service.claim_checks import answer_claim

    teacher, parent, event_id = await _shared_reported_camp(database)
    assert teacher["providerId"] is not None
    regs = await db.db.query("SELECT id, player_name FROM event_registrations WHERE event_id = $1", [event_id])
    noah = next(r for r in regs if "Noah" in r["player_name"])
    leo = next(r for r in regs if "Leo" in r["player_name"])
    await host.remove_signup(db.db, teacher, noah["id"], "full")
    members = await _coach_pending_money(db.db, teacher)
    assert sum(m["sentCents"] or 0 for m in members) == 15000
    pay = await to_pay_read(db.db, parent["userId"])
    items = (pay.get("toPay") or {}).get("items") or []
    assert len(items) == 2 and all(i["reported"] and i["amountText"] == "$75" for i in items)
    actions = await _pending_actions(db.db, teacher)
    got = [a for a in actions if a["key"] == "gotIt"]
    assert sorted(a["command"] for a in got) == ["events.markPaid", "money.claimAnswer"]
    seen = await answer_claim(db.db, teacher["providerId"], None, None, None, noah["id"], True)
    assert "$75" in seen["message"]
    members = await _coach_pending_money(db.db, teacher)
    assert [m["player"] for m in members] == ["Leo Lee"]
    assert members[0]["state"] == "sent"
    await host.mark_signup_paid(db.db, teacher, leo["id"], "venmo")
    dues = await db.db.query("SELECT amount_cents FROM refunds_due WHERE provider_id = $1 ORDER BY amount_cents, id", [teacher["providerId"]])
    assert [d["amount_cents"] for d in dues] == [7500]
    receipts = await db.db.query("SELECT amount_cents FROM outside_receipts WHERE provider_id = $1 ORDER BY amount_cents, id", [teacher["providerId"]])
    assert [r["amount_cents"] for r in receipts] == [7500, 7500]
    members = await _coach_pending_money(db.db, teacher)
    assert not [m for m in members if m["state"] == "sent"]


async def test_refund_rows_say_refund_to_send_and_complete_both_sides(database: db.Db) -> None:
    from app.domains.events.service import host, host_days
    from app.domains.payments.service.claim_checks import answer_claim
    from app.domains.payments.service.refunds_due import acknowledge_refund

    teacher, parent, event_id = await _shared_reported_camp(database)
    assert teacher["providerId"] is not None
    days = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    await host_days.cancel_event_day(db.db, teacher, event_id, days[0]["id"], CancelReason(reason="Sick"))
    await host_days.cancel_event_day(db.db, teacher, event_id, days[1]["id"], CancelReason(reason="Sick"))
    await answer_claim(db.db, teacher["providerId"], None, "ord_shared_report", None, None, True)
    coach_book = await money_ledger(db.db, teacher)
    assert repr(coach_book["pending"]).count("Refund to send") == 4
    assert "Refund to Grace" not in repr(coach_book)
    coach_done = [r for months in coach_book["completed"] for r in months["rows"]]
    assert sum(r["amountCents"] for r in coach_done if r["amountCents"] > 0) == 15000
    dues = await db.db.query("SELECT id, registration_id FROM refunds_due WHERE provider_id = $1 ORDER BY id", [teacher["providerId"]])
    for due in dues:
        await host.mark_refund_sent(db.db, teacher, due["registration_id"], due["id"])
    for due in dues:
        await acknowledge_refund(db.db, parent["userId"], due["id"])
    coach_book = await money_ledger(db.db, teacher)
    assert "Refund to send" not in repr(coach_book["pending"])
    coach_done = [r for months in coach_book["completed"] for r in months["rows"]]
    assert sum(r["amountCents"] for r in coach_done if r["amountCents"] < 0) == -15000
    family_book = await money_ledger(db.db, parent)
    family_done = [r for months in family_book["completed"] for r in months["rows"]]
    assert sum(r["amountCents"] for r in family_done if r["amountCents"] > 0) == 15000
    assert sum(r["amountCents"] for r in family_done if r["amountCents"] < 0) == -15000


async def test_precancelled_day_stays_out_of_made_for_days(database: db.Db) -> None:
    from app.domains.events.service import family as family_svc
    from app.domains.events.service import host_days

    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alexr' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Lee")
    noah = await world.junior(parent, "Noah", 2016)
    leo = await world.junior(parent, "Leo", 2018)
    camp = await world.camp(
        teacher,
        title="Rain Camp",
        audience="all",
        methods=["venmo"],
        schedule={"startDate": world.in_days(2), "endDate": world.in_days(4), "startTime": "09:00", "endTime": "12:00"},
        options=[{"label": "Whole camp", "priceCents": 9000}],
    )
    event_id = camp["event"]["id"]
    await world.registered(parent, camp, playerId=noah["id"])
    await world.registered(parent, camp, playerId=leo["id"])
    await db.db.query(
        "INSERT INTO orders (id, payer_user_id, provider_id, kind, request_id) VALUES ('ord_rain_report', $1, $2, 'event', 'request_rain_report')",
        [parent["userId"], teacher["providerId"]],
    )
    await db.db.query("UPDATE event_registrations SET order_id = 'ord_rain_report' WHERE event_id = $1", [event_id])
    days = await db.db.query("SELECT id, date::text AS d FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    assert len(days) == 3
    await host_days.cancel_event_day(db.db, teacher, event_id, days[1]["id"], CancelReason(reason="Rain"))
    regs = await db.db.query("SELECT id FROM event_registrations WHERE event_id = $1 ORDER BY created_at, id", [event_id])
    for reg in regs:
        await family_svc.mark_own_sent(db.db, parent, reg["id"], "venmo", None)
    frozen = await db.db.query("SELECT billed_day_ids FROM event_registrations WHERE event_id = $1", [event_id])
    assert all(sorted(r["billed_day_ids"] or []) == sorted([days[0]["id"], days[2]["id"]]) for r in frozen)
    members = await _coach_pending_money(db.db, teacher)
    assert all(len(m["billedDays"] or []) == 2 for m in members)
    assert sum(m["sentCents"] or 0 for m in members) == 12000
    pay = await to_pay_read(db.db, parent["userId"])
    items = (pay.get("toPay") or {}).get("items") or []
    assert len(items) == 1 and items[0]["reported"] and items[0]["amountText"] == "$120"
    await host_days.cancel_event_day(db.db, teacher, event_id, days[0]["id"], CancelReason(reason="Sick"))
    await host_days.cancel_event_day(db.db, teacher, event_id, days[2]["id"], CancelReason(reason="Sick"))
    members = await _coach_pending_money(db.db, teacher)
    assert all(len(m["billedDays"] or []) == 2 for m in members)
    actions = await _pending_actions(db.db, teacher)
    [got] = [a for a in actions if a["key"] == "gotIt"]
    assert got["command"] == "money.claimAnswer"
    assert (got["confirm"] or "").startswith("Received $120 from Dave")
    assert "Only confirm money you already have" not in (got["confirm"] or "")
    assert days[1]["d"][5:].replace("-", "/") not in (got["confirm"] or "")
    book = await money_ledger(db.db, teacher)
    assert [(r["amountCents"], r["label"]) for r in book["pending"]] == [(12000, "Dave says they paid $120")]
    family = await money_ledger(db.db, parent)
    assert [(r["amountCents"], r["label"]) for r in family["pending"]] == [(-12000, "You paid $120 · waiting for Alex")]


async def test_answer_split_marks_each_day_on_its_refund(database: db.Db) -> None:
    from app.domains.events.service import host_days
    from app.domains.payments.service.claim_checks import answer_claim
    from app.domains.payments.service.ledger import money_ledger

    teacher, parent, event_id = await _shared_reported_camp(database)
    assert teacher["providerId"] is not None
    days = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    await host_days.cancel_event_day(db.db, teacher, event_id, days[0]["id"], CancelReason(reason="Sick"))
    await host_days.cancel_event_day(db.db, teacher, event_id, days[1]["id"], CancelReason(reason="Sick"))
    await answer_claim(db.db, teacher["providerId"], None, "ord_shared_report", None, None, True)
    dues = await db.db.query("SELECT day_id, amount_cents FROM refunds_due WHERE provider_id = $1 ORDER BY amount_cents, day_id", [teacher["providerId"]])
    assert sorted((d["day_id"], d["amount_cents"]) for d in dues) == sorted(
        [
            (days[0]["id"], 3750),
            (days[0]["id"], 3750),
            (days[1]["id"], 3750),
            (days[1]["id"], 3750),
        ]
    )
    book = await money_ledger(db.db, teacher)
    labels = sorted(r["forText"] or "" for r in book["pending"])
    assert len(labels) == 4 and all(" and " not in text for text in labels)
    family = await money_ledger(db.db, parent)
    dave = sorted(r["forText"] or "" for r in family["pending"] if r["forText"])
    assert len(dave) == 4 and all(" and " not in text for text in dave)


async def test_day_cancel_marks_the_day_on_direct_and_card_refunds(database: db.Db) -> None:
    from app.domains.events.service import host, host_days
    from app.domains.payments.service.core import execute_refunds
    from app.domains.payments.service.ledger import money_ledger

    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alexr' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Lee")
    noah = await world.junior(parent, "Noah", 2016)
    mia = await world.junior(parent, "Mia", 2018)
    camp = await world.camp(
        teacher,
        title="Mixed Camp",
        audience="all",
        methods=["venmo"],
        schedule={"startDate": world.in_days(2), "endDate": world.in_days(3), "startTime": "09:00", "endTime": "12:00"},
        options=[{"label": "Whole camp", "priceCents": 6000}],
    )
    event_id = camp["event"]["id"]
    await world.registered(parent, camp, playerId=noah["id"])
    await world.registered(parent, camp, playerId=mia["id"])
    regs = await db.db.query("SELECT id, player_name FROM event_registrations WHERE event_id = $1", [event_id])
    cash = next(r for r in regs if "Noah" in r["player_name"])
    card = next(r for r in regs if "Mia" in r["player_name"])
    await db.db.query("UPDATE event_registrations SET payment_status = 'due', pay_method = 'venmo' WHERE id = $1", [cash["id"]])
    await host.mark_signup_paid(db.db, teacher, cash["id"], "venmo")
    await db.db.query(
        "INSERT INTO payments (id, provider_id, payer_user_id, purpose, registration_id, amount_cents, processing_fee_cents, platform_fee_cents,"
        " mode, status, processor, idempotency_key, paid_at) VALUES ('pay_mixed', $1, $2, 'event', $3, 6000, 0, 0,"
        " 'checkout', 'succeeded', 'dev', 'idem_mixed', now())",
        [teacher["providerId"], parent["userId"], card["id"]],
    )
    await db.db.query("UPDATE event_registrations SET payment_status = 'paid', pay_method = 'card' WHERE id = $1", [card["id"]])
    days = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    await host_days.cancel_event_day(db.db, teacher, event_id, days[0]["id"], CancelReason(reason="Sick"))
    [due] = await db.db.query("SELECT day_id, amount_cents FROM refunds_due WHERE provider_id = $1", [teacher["providerId"]])
    assert (due["day_id"], due["amount_cents"]) == (days[0]["id"], 3000)
    await execute_refunds(db.db, ["pay_mixed"])
    [refund] = await db.db.query("SELECT day_id, amount_cents FROM payment_refunds WHERE payment_id = 'pay_mixed'", [])
    assert (refund["day_id"], refund["amount_cents"]) == (days[0]["id"], 3000)
    book = await money_ledger(db.db, teacher)
    texts = sorted(r["forText"] or "" for r in book["pending"] if r["forText"])
    assert texts and all(" and " not in text for text in texts)
