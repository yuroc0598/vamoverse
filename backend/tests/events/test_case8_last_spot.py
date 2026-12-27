import re
from typing import Any

import pytest

from app.core import db
from app.domains.events.schemas import NewEvent
from app.domains.events.service import family as family_svc
from app.domains.events.service import host_events as host_events_svc
from app.domains.events.service import waitlist as waitlist_svc
from app.domains.events.signup_schemas import NewRegistration
from app.domains.payments.service.processor import get_processor
from app.domains.payments.service.stopped import payment_stopped_for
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
        "capacity": 1,
        "schedule": {"startDate": world.in_days(9), "endDate": world.in_days(11), "startTime": "09:00", "endTime": "12:00"},
        "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
        "methods": ["card"],
        "options": [{"label": "Whole camp", "priceCents": 15000}],
    }
    data.update(over)
    detail = await host_events_svc.create_event(db.db, coach["providerId"], coach, NewEvent.model_validate(data))
    await host_events_svc.publish_event(db.db, coach, detail["event"]["id"])
    return detail


async def _held_card_reg(database: db.Db, parent: dict, event_id: str, option_id: str, player_id: str) -> str:
    placed = await family_svc.register_family(
        database,
        parent,
        event_id,
        NewRegistration.model_validate({"option_id": option_id, "player_id": player_id, "photoConsent": True, "method": "card"}),
        "req_test",
        None,
    )
    assert placed["checkoutUrl"]
    return placed["registration"]["id"]


async def _payment_for(reg_id: str) -> dict:
    [payment] = await db.db.query("SELECT id, quote_version, quote_snapshot, status FROM payments WHERE registration_id = $1", [reg_id])
    return payment


async def _spy(monkeypatch: pytest.MonkeyPatch) -> dict[str, list[str]]:
    calls: dict[str, list[str]] = {"captured": [], "released": []}
    proc = await get_processor()

    async def _capture(payment_intent_id: str, payment_id: str) -> None:
        calls["captured"].append(payment_id)

    async def _release(payment_intent_id: str, payment_id: str) -> None:
        calls["released"].append(payment_id)

    monkeypatch.setattr(proc, "capture_payment", _capture)
    monkeypatch.setattr(proc, "release_payment", _release)
    return calls


async def _settle(database: db.Db, payment_id: str, tag: str) -> None:
    event = {"type": "checkout.completed", "paymentId": payment_id, "paymentIntentId": f"pi_dev_{payment_id}", "card": CARD}
    assert await apply_processor_event(database, f"evt_{tag}", event, "dev") == "processed"


async def test_last_spot_taken_while_page_open_stops_without_charge(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    coach = await _coach()
    detail = await _camp(coach)
    event_id = detail["event"]["id"]
    option_id = detail["options"][0]["id"]
    parent = await world.player("Camp Parent")
    noah = await world.junior(parent, "Noah Camp", 2015)
    noah_reg = await _held_card_reg(database, parent, event_id, option_id, noah["id"])
    payment = await _payment_for(noah_reg)
    parent2 = await world.player("Second Parent")
    leo = await world.junior(parent2, "Leo Camp", 2016)
    placed = await family_svc.register_family(
        database,
        parent2,
        event_id,
        NewRegistration.model_validate({"option_id": option_id, "player_id": leo["id"], "photoConsent": True, "method": "card"}),
        "req_second",
        None,
    )
    assert placed["registration"]["status"] == "waitlisted"
    await db.db.query("UPDATE event_registrations SET status = 'confirmed' WHERE id = $1", [placed["registration"]["id"]])
    calls = await _spy(monkeypatch)
    await _settle(database, payment["id"], "case8")
    assert calls["captured"] == []
    assert calls["released"] == [payment["id"]]
    [n] = await db.db.query("SELECT count(*)::int AS n FROM payments WHERE registration_id = $1 AND status = 'succeeded'", [noah_reg])
    assert n["n"] == 0
    [reg] = await db.db.query("SELECT status, payment_status AS ps FROM event_registrations WHERE id = $1", [noah_reg])
    assert reg["status"] == "expired"
    stopped = await payment_stopped_for(database, "registration", noah_reg, reg["status"], reg["ps"])
    assert stopped is not None
    assert stopped["lines"] == ["The last spot was just taken.", "Nothing was booked or charged."]


async def test_lapsed_hold_with_free_spot_names_hold_time(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    coach = await _coach()
    detail = await _camp(coach)
    event_id = detail["event"]["id"]
    option_id = detail["options"][0]["id"]
    parent = await world.player("Camp Parent")
    noah = await world.junior(parent, "Noah Camp", 2015)
    noah_reg = await _held_card_reg(database, parent, event_id, option_id, noah["id"])
    payment = await _payment_for(noah_reg)
    await db.db.query("UPDATE event_registrations SET hold_expires_at = now() - interval '1 hour' WHERE id = $1", [noah_reg])
    calls = await _spy(monkeypatch)
    await _settle(database, payment["id"], "case8lapse")
    assert calls["captured"] == []
    assert calls["released"] == [payment["id"]]
    [reg] = await db.db.query("SELECT status, payment_status AS ps FROM event_registrations WHERE id = $1", [noah_reg])
    assert reg["status"] == "expired"
    stopped = await payment_stopped_for(database, "registration", noah_reg, reg["status"], reg["ps"])
    assert stopped is not None
    assert len(stopped["lines"]) == 2 and stopped["lines"][1] == "Nothing was booked or charged."
    assert re.fullmatch(r"Your spot was held until \d{1,2}:\d{2} [AP]M\.", stopped["lines"][0]), stopped["lines"]


async def test_lapsed_hold_with_taken_spot_says_last_spot(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    coach = await _coach()
    detail = await _camp(coach)
    event_id = detail["event"]["id"]
    option_id = detail["options"][0]["id"]
    parent = await world.player("Camp Parent")
    noah = await world.junior(parent, "Noah Camp", 2015)
    noah_reg = await _held_card_reg(database, parent, event_id, option_id, noah["id"])
    payment = await _payment_for(noah_reg)
    parent2 = await world.player("Second Parent")
    leo = await world.junior(parent2, "Leo Camp", 2016)
    placed = await family_svc.register_family(
        database,
        parent2,
        event_id,
        NewRegistration.model_validate({"option_id": option_id, "player_id": leo["id"], "photoConsent": True, "method": "card"}),
        "req_lapse_take",
        None,
    )
    await waitlist_svc.admit_registration(db.db, placed["registration"]["id"])
    await db.db.query("UPDATE event_registrations SET hold_expires_at = now() - interval '1 hour' WHERE id = $1", [noah_reg])
    calls = await _spy(monkeypatch)
    await _settle(database, payment["id"], "case8lapsetake")
    assert calls["captured"] == []
    [reg] = await db.db.query("SELECT status, payment_status AS ps FROM event_registrations WHERE id = $1", [noah_reg])
    assert reg["status"] == "expired"
    stopped = await payment_stopped_for(database, "registration", noah_reg, reg["status"], reg["ps"])
    assert stopped is not None
    assert stopped["lines"] == ["The last spot was just taken.", "Nothing was booked or charged."]
