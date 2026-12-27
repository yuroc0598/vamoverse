from app.core import db
from app.core.db import Db
from app.domains.events.schemas import NewEvent
from app.domains.events.service import family as family_svc
from app.domains.events.service import host_events as host_events_svc
from app.domains.events.signup_schemas import NewRegistration
from app.domains.settlement.service.settlement import apply_processor_event
from app.shared.format_money import format_money
from tests import world

CARD = {"id": "pm_camp_4242", "brand": "visa", "last4": "4242"}


async def _coach() -> dict:
    coach = await world.coach()
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = 'acct_test' WHERE id = $1",
        [coach["providerId"]],
    )
    return coach


async def _camp(coach: dict) -> dict:
    detail = await host_events_svc.create_event(
        db.db,
        coach["providerId"],
        coach,
        NewEvent.model_validate(
            {
                "kind": "camp",
                "title": "Junior Camp",
                "audience": "all",
                "locationName": "Central Park Courts",
                "capacity": 20,
                "schedule": {"startDate": world.in_days(9), "endDate": world.in_days(11), "startTime": "09:00", "endTime": "12:00"},
                "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
                "methods": ["card"],
                "options": [{"label": "Whole camp", "priceCents": 15000}],
            }
        ),
    )
    await host_events_svc.publish_event(db.db, coach, detail["event"]["id"])
    return detail


async def _succeed(reg_id: str, tag: str) -> None:
    [payment] = await db.db.query("SELECT id, checkout_session_id FROM payments WHERE registration_id = $1 AND status = 'pending'", [reg_id])
    assert (
        await apply_processor_event(
            db.db,
            f"evt_{tag}",
            {
                "type": "checkout.completed",
                "paymentId": payment["id"],
                "paymentIntentId": f"pi_dev_{tag}",
                "card": CARD,
                "sessionId": payment["checkout_session_id"],
            },
            "dev",
        )
        == "processed"
    )


async def test_bill_paid_sums_both_kids_on_one_order(database: Db) -> None:
    coach = await _coach()
    parent = await world.player("Dave Kim")
    camp = await _camp(coach)
    event_id, option_id = camp["event"]["id"], camp["options"][0]["id"]
    noah = await world.junior(parent, "Noah Kim", 2015)
    leo = await world.junior(parent, "Leo Kim", 2017)
    placed = await family_svc.register_family(
        db.db,
        parent,
        event_id,
        NewRegistration.model_validate(
            {
                "entries": [
                    {"player_id": noah["id"], "option_id": option_id},
                    {"player_id": leo["id"], "option_id": option_id},
                ],
                "photoConsent": True,
                "method": "card",
            }
        ),
        "req_bill_paid",
        None,
    )
    assert placed["order"]
    [noah_id, _leo_id] = [r["id"] for r in placed["registrations"]]
    await _succeed(noah_id, "noah")
    [expect] = await db.db.query(
        "SELECT COALESCE(sum(p.amount_cents + p.processing_fee_cents), 0)::int AS n FROM payments p "
        "JOIN event_registrations r ON r.id = p.registration_id WHERE r.order_id = $1 AND p.status = 'succeeded'",
        [placed["order"]["id"]],
    )
    mine = await family_svc.get_registration_detail(db.db, parent, noah_id, None)
    assert mine["paidCents"] == expect["n"] > 15000
    assert mine["order"] and mine["order"]["playersText"] == "Noah and Leo"
    assert mine["headline"]["title"] == f"You’re signed up · Paid {format_money(expect['n'])}"


async def test_bill_refunded_sums_a_refund_of_one_kid(database: Db) -> None:
    coach = await _coach()
    parent = await world.player("Dave Kim")
    camp = await _camp(coach)
    event_id, option_id = camp["event"]["id"], camp["options"][0]["id"]
    noah = await world.junior(parent, "Noah Kim", 2015)
    leo = await world.junior(parent, "Leo Kim", 2017)
    placed = await family_svc.register_family(
        db.db,
        parent,
        event_id,
        NewRegistration.model_validate(
            {
                "entries": [
                    {"player_id": noah["id"], "option_id": option_id},
                    {"player_id": leo["id"], "option_id": option_id},
                ],
                "photoConsent": True,
                "method": "card",
            }
        ),
        "req_bill_refund",
        None,
    )
    [noah_id, leo_id] = [r["id"] for r in placed["registrations"]]
    await _succeed(noah_id, "noah2")
    await db.db.query("UPDATE payments SET refund_requested_cents = 7500 WHERE registration_id = $1 AND status = 'succeeded'", [leo_id])
    mine = await family_svc.get_registration_detail(db.db, parent, noah_id, None)
    assert mine["refundedCents"] == 7500
    assert mine["paidCents"] > 15000
