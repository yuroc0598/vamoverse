from typing import Any

from app.core import db
from app.domains.events.schemas import NewEvent
from app.domains.events.service import family as family_svc
from app.domains.events.service import host_access
from app.domains.events.service import host_events as host_events_svc
from app.domains.events.signup_schemas import NewRegistration
from app.domains.settlement.service.settlement import apply_processor_event
from tests import world

CARD = {"id": "pm_camp_4242", "brand": "visa", "last4": "4242"}


async def _coach() -> dict:
    coach = await world.coach()
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = 'acct_test' WHERE id = $1",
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
        "schedule": {"startDate": world.in_days(9), "endDate": world.in_days(10), "startTime": "09:00", "endTime": "12:00"},
        "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
        "methods": ["card"],
        "options": [{"label": "Whole camp", "priceCents": 15000}],
    }
    data.update(over)
    detail = await host_events_svc.create_event(db.db, coach["providerId"], coach, NewEvent.model_validate(data))
    await host_events_svc.publish_event(db.db, coach, detail["event"]["id"])
    return detail


async def test_day_cancel_question_splits_card_fee(database: db.Db) -> None:
    coach = await _coach()
    detail = await _camp(coach)
    event_id = detail["event"]["id"]
    option_id = detail["options"][0]["id"]
    day_id = detail["days"][0]["id"]
    parent = await world.player("Camp Parent")
    noah = await world.junior(parent, "Noah Camp", 2015)
    placed = await family_svc.register_family(
        database,
        parent,
        event_id,
        NewRegistration.model_validate({"option_id": option_id, "player_id": noah["id"], "photoConsent": True, "method": "card"}),
        "req_fee_split",
        None,
    )
    assert placed["checkoutUrl"]
    [payment] = await db.db.query("SELECT id FROM payments WHERE registration_id = $1", [placed["registration"]["id"]])
    event = {"type": "checkout.completed", "paymentId": payment["id"], "paymentIntentId": f"pi_dev_{payment['id']}", "card": CARD}
    assert await apply_processor_event(database, "evt_fee_split", event, "dev") == "processed"
    preview = await host_access.preview_camp_cancel(event_id, day_id)
    cards = [line for fam in preview["question"]["families"] for line in fam["lines"] if line["way"] == "card"]
    assert len(cards) == 1
    [line] = cards
    assert line["cardFeeCents"] is not None and line["cardFeeCents"] > 0
    assert line["priceCents"] is not None and line["priceCents"] == 7500
    assert line["priceCents"] + line["cardFeeCents"] == line["amountCents"]


async def test_day_cancel_question_without_card_stays_bare(database: db.Db) -> None:
    coach = await _coach()
    detail = await _camp(coach)
    event_id = detail["event"]["id"]
    option_id = detail["options"][0]["id"]
    day_id = detail["days"][0]["id"]
    parent = await world.player("Camp Parent")
    noah = await world.junior(parent, "Noah Camp", 2015)
    placed = await family_svc.register_family(
        database,
        parent,
        event_id,
        NewRegistration.model_validate({"option_id": option_id, "player_id": noah["id"], "photoConsent": True, "method": "card"}),
        "req_fee_bare",
        None,
    )
    assert placed["registration"]["status"] == "held"
    preview = await host_access.preview_camp_cancel(event_id, day_id)
    cards = [line for fam in preview["question"]["families"] for line in fam["lines"] if line["way"] == "card"]
    assert cards == []
