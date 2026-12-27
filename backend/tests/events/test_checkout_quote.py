from datetime import timedelta
from typing import Any

import pytest

from app.core import clock, db
from app.domains.events.schemas import NewEvent
from app.domains.events.service import checkout as checkout_svc
from app.domains.events.service import checkout_quote as checkout_quote_svc
from app.domains.events.service import family as family_svc
from app.domains.events.service import host_events as host_events_svc
from app.domains.events.service import registration_detail as detail_svc
from app.domains.events.service.events import get_event_row
from app.domains.events.service.withdrawals import cancel_registration
from app.domains.events.signup_schemas import NewRegistration
from app.domains.payments.service import orders as orders_svc
from app.domains.payments.service.processor import get_processor
from app.domains.payments.service.quote_core import check_money_quote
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
        "schedule": {"startDate": world.in_days(9), "endDate": world.in_days(11), "startTime": "09:00", "endTime": "12:00"},
        "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
        "methods": ["card"],
        "options": [{"label": "Whole camp", "priceCents": 15000}],
    }
    data.update(over)
    detail = await host_events_svc.create_event(db.db, coach["providerId"], coach, NewEvent.model_validate(data))
    await host_events_svc.publish_event(db.db, coach, detail["event"]["id"])
    return detail


async def _junior(parent: dict, name: str) -> dict:
    return await world.junior(parent, name, 2015)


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


async def test_camp_checkout_stores_a_quote_the_current_builder_matches(database: db.Db) -> None:
    coach = await _coach()
    detail = await _camp(coach)
    parent = await world.player("Camp Parent")
    junior = await _junior(parent, "Noah Camp")
    reg_id = await _held_card_reg(database, parent, detail["event"]["id"], detail["options"][0]["id"], junior["id"])
    payment = await _payment_for(reg_id)
    assert payment["quote_version"]
    live = await checkout_quote_svc.current_quote_for(database, payment["id"])
    assert live is not None
    assert (live["totalCents"], live["refundCents"]) == (payment["quote_snapshot"]["totalCents"], 15000)
    stored = {**payment["quote_snapshot"], "version": payment["quote_version"]}
    assert check_money_quote(stored, live)["ok"] is True


async def test_deadline_pass_releases_and_keeps_reg_unpaid(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    coach = await _coach()
    detail = await _camp(coach)
    parent = await world.player("Camp Parent")
    junior = await _junior(parent, "Noah Camp")
    reg_id = await _held_card_reg(database, parent, detail["event"]["id"], detail["options"][0]["id"], junior["id"])
    payment = await _payment_for(reg_id)
    await db.db.query("UPDATE event_days SET starts_at = starts_at - interval '7 days', date = date - 7 WHERE event_id = $1", [detail["event"]["id"]])
    live = await checkout_quote_svc.current_quote_for(database, payment["id"])
    assert live is not None
    stored = {**payment["quote_snapshot"], "version": payment["quote_version"]}
    assert check_money_quote(stored, live)["ok"] is False
    calls = await _spy(monkeypatch)
    await _settle(database, payment["id"], "camp_deadline")
    [row] = await db.db.query("SELECT status, quote_outcome AS outcome FROM payments WHERE id = $1", [payment["id"]])
    assert row["status"] == "canceled"
    assert row["outcome"]["ok"] is False
    assert calls == {"captured": [], "released": [payment["id"]]}
    [reg] = await db.db.query("SELECT status, payment_status FROM event_registrations WHERE id = $1", [reg_id])
    assert (reg["status"], reg["payment_status"]) == ("held", "due")


async def test_day_cancelled_while_open_releases(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    coach = await _coach()
    detail = await _camp(coach)
    parent = await world.player("Camp Parent")
    junior = await _junior(parent, "Noah Camp")
    reg_id = await _held_card_reg(database, parent, detail["event"]["id"], detail["options"][0]["id"], junior["id"])
    payment = await _payment_for(reg_id)
    await db.db.query(
        "UPDATE event_days SET status = 'cancelled' WHERE id = (SELECT id FROM event_days WHERE event_id = $1 ORDER BY date LIMIT 1)", [detail["event"]["id"]]
    )
    live = await checkout_quote_svc.current_quote_for(database, payment["id"])
    assert live is not None
    stored = {**payment["quote_snapshot"], "version": payment["quote_version"]}
    assert check_money_quote(stored, live)["ok"] is False
    calls = await _spy(monkeypatch)
    await _settle(database, payment["id"], "camp_day")
    [row] = await db.db.query("SELECT status FROM payments WHERE id = $1", [payment["id"]])
    assert row["status"] == "canceled"
    assert calls == {"captured": [], "released": [payment["id"]]}


async def test_price_change_releases(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    coach = await _coach()
    detail = await _camp(coach)
    parent = await world.player("Camp Parent")
    junior = await _junior(parent, "Noah Camp")
    reg_id = await _held_card_reg(database, parent, detail["event"]["id"], detail["options"][0]["id"], junior["id"])
    payment = await _payment_for(reg_id)
    await db.db.query("UPDATE event_registrations SET price_cents = 16000 WHERE id = $1", [reg_id])
    live = await checkout_quote_svc.current_quote_for(database, payment["id"])
    assert live is not None
    stored = {**payment["quote_snapshot"], "version": payment["quote_version"]}
    assert check_money_quote(stored, live)["ok"] is False
    calls = await _spy(monkeypatch)
    await _settle(database, payment["id"], "camp_price")
    [row] = await db.db.query("SELECT status FROM payments WHERE id = $1", [payment["id"]])
    assert row["status"] == "canceled"
    assert calls == {"captured": [], "released": [payment["id"]]}


async def test_two_children_cover_both_regs(database: db.Db) -> None:
    coach = await _coach()
    detail = await _camp(coach)
    parent = await world.player("Camp Parent")
    first = await _junior(parent, "Noah Camp")
    second = await _junior(parent, "Leo Camp")
    placed = await family_svc.register_family(
        database,
        parent,
        detail["event"]["id"],
        NewRegistration.model_validate(
            {
                "entries": [
                    {"player_id": first["id"], "option_id": detail["options"][0]["id"]},
                    {"player_id": second["id"], "option_id": detail["options"][0]["id"]},
                ],
                "photoConsent": True,
                "method": "card",
            }
        ),
        "req_test",
        None,
    )
    assert placed["checkoutUrl"]
    assert placed["order"]
    [lead] = await db.db.query("SELECT id, quote_version, quote_snapshot FROM payments WHERE registration_id = $1", [placed["registrations"][0]["id"]])
    assert lead["quote_version"]
    live = await checkout_quote_svc.current_quote_for(database, lead["id"])
    assert live is not None
    stored = {**lead["quote_snapshot"], "version": lead["quote_version"]}
    assert check_money_quote(stored, live)["ok"] is True
    await db.db.query("UPDATE event_registrations SET price_cents = 16000 WHERE id = $1", [placed["registrations"][1]["id"]])
    moved = await checkout_quote_svc.current_quote_for(database, lead["id"])
    assert moved is not None
    assert check_money_quote(stored, moved)["ok"] is False


async def test_tournament_checkout_stores_a_quote(database: db.Db) -> None:
    coach = await _coach()
    detail = await _camp(
        coach,
        kind="match",
        title="Open Singles",
        options=[{"label": "Open", "priceCents": 500, "capacity": 16, "division": {"format": "singles", "gender": "open"}}],
    )
    actor = await world.player()
    [prow] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [actor["userId"]])
    reg_id = await _held_card_reg(database, actor, detail["event"]["id"], detail["options"][0]["id"], prow["id"])
    payment = await _payment_for(reg_id)
    assert payment["quote_version"]
    live = await checkout_quote_svc.current_quote_for(database, payment["id"])
    assert live is not None
    stored = {**payment["quote_snapshot"], "version": payment["quote_version"]}
    assert check_money_quote(stored, live)["ok"] is True


async def _row(database: db.Db, payment_id: str) -> dict:
    [row] = await database.query("SELECT status, quote_outcome AS outcome FROM payments WHERE id = $1", [payment_id])
    return row


async def test_second_tap_succeeds_once_then_cancel_follows_new_terms(database: db.Db, monkeypatch) -> None:
    coach = await _coach()
    detail = await _camp(coach)
    parent = await world.player("Camp Parent")
    junior = await _junior(parent, "Noah Camp")
    reg_id = await _held_card_reg(database, parent, detail["event"]["id"], detail["options"][0]["id"], junior["id"])
    [payment] = await db.db.query("SELECT id, checkout_session_id FROM payments WHERE registration_id = $1", [reg_id])
    await db.db.query("UPDATE event_days SET starts_at = starts_at - interval '7 days', date = date - 7 WHERE event_id = $1", [detail["event"]["id"]])
    calls = await _spy(monkeypatch)
    event = {
        "type": "checkout.completed",
        "paymentId": payment["id"],
        "paymentIntentId": "pi_dev_first",
        "card": CARD,
        "sessionId": payment["checkout_session_id"],
    }
    assert await apply_processor_event(database, "evt_arc1", event, "dev") == "processed"
    assert (await _row(database, payment["id"]))["status"] == "canceled"
    assert calls == {"captured": [], "released": [payment["id"]]}

    url2, _repriced = await checkout_svc.registration_checkout_url(database, reg_id)
    assert url2
    [second] = await db.db.query("SELECT id, checkout_session_id, amount_cents FROM payments WHERE registration_id = $1 AND status = 'pending'", [reg_id])
    event2 = {
        "type": "checkout.completed",
        "paymentId": second["id"],
        "paymentIntentId": "pi_dev_second",
        "card": CARD,
        "sessionId": second["checkout_session_id"],
    }
    assert await apply_processor_event(database, "evt_arc2", event2, "dev") == "processed"
    assert await apply_processor_event(database, "evt_arc2", event2, "dev") == "duplicate"
    rows = await db.db.query("SELECT status FROM payments WHERE registration_id = $1 AND status = 'succeeded'", [reg_id])
    assert len(rows) == 1
    assert calls["captured"] == [second["id"]]
    [reg] = await db.db.query("SELECT status, payment_status FROM event_registrations WHERE id = $1", [reg_id])
    assert (reg["status"], reg["payment_status"]) == ("confirmed", "paid")

    outcome = await cancel_registration(database, reg_id)
    assert outcome["refundedCents"] == 7500
    [asked] = await db.db.query("SELECT refund_requested_cents FROM payments WHERE id = $1", [second["id"]])
    assert asked["refund_requested_cents"] == 7500


async def test_open_bill_from_money_releases_and_stays_open(database: db.Db, monkeypatch) -> None:
    coach = await _coach()
    await db.db.query("UPDATE providers SET venmo_handle = 'alex-tennis' WHERE id = $1", [coach["providerId"]])
    detail = await _camp(coach, methods=["card", "venmo"])
    parent = await world.player("Camp Parent")
    junior = await _junior(parent, "Noah Camp")
    placed = await family_svc.register_family(
        database,
        parent,
        detail["event"]["id"],
        NewRegistration.model_validate({"option_id": detail["options"][0]["id"], "player_id": junior["id"], "photoConsent": True, "method": "venmo"}),
        "req_test",
        None,
    )
    reg_id = placed["registration"]["id"]

    assert await checkout_svc.registration_balance_url(database, reg_id)
    [payment] = await db.db.query("SELECT id, quote_version FROM payments WHERE registration_id = $1", [reg_id])
    assert payment["quote_version"]
    await db.db.query("UPDATE event_days SET starts_at = starts_at - interval '7 days', date = date - 7 WHERE event_id = $1", [detail["event"]["id"]])
    calls = await _spy(monkeypatch)
    await _settle(database, payment["id"], "camp_balance")
    assert (await _row(database, payment["id"]))["status"] == "canceled"
    assert calls == {"captured": [], "released": [payment["id"]]}
    [reg] = await db.db.query("SELECT status, payment_status FROM event_registrations WHERE id = $1", [reg_id])
    assert (reg["status"], reg["payment_status"]) == ("confirmed", "due")


async def test_tournament_deadline_releases(database: db.Db, monkeypatch) -> None:
    coach = await _coach()
    detail = await _camp(
        coach,
        kind="match",
        title="Open Singles",
        options=[{"label": "Open", "priceCents": 500, "capacity": 16, "division": {"format": "singles", "gender": "open"}}],
    )
    actor = await world.player()
    [prow] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [actor["userId"]])
    reg_id = await _held_card_reg(database, actor, detail["event"]["id"], detail["options"][0]["id"], prow["id"])
    payment = await _payment_for(reg_id)
    await db.db.query("UPDATE event_days SET starts_at = starts_at - interval '7 days', date = date - 7 WHERE event_id = $1", [detail["event"]["id"]])
    calls = await _spy(monkeypatch)
    await _settle(database, payment["id"], "match_deadline")
    assert (await _row(database, payment["id"]))["status"] == "canceled"
    assert calls == {"captured": [], "released": [payment["id"]]}


async def test_day_moved_releases(database: db.Db, monkeypatch) -> None:
    coach = await _coach()
    detail = await _camp(coach)
    parent = await world.player("Camp Parent")
    junior = await _junior(parent, "Noah Camp")
    reg_id = await _held_card_reg(database, parent, detail["event"]["id"], detail["options"][0]["id"], junior["id"])
    payment = await _payment_for(reg_id)
    await db.db.query(
        "UPDATE event_days SET starts_at = starts_at + interval '2 days', ends_at = ends_at + interval '2 days', date = date + 2 "
        "WHERE id = (SELECT id FROM event_days WHERE event_id = $1 ORDER BY date DESC LIMIT 1)",
        [detail["event"]["id"]],
    )
    calls = await _spy(monkeypatch)
    await _settle(database, payment["id"], "camp_moved")
    assert (await _row(database, payment["id"]))["status"] == "canceled"
    assert calls == {"captured": [], "released": [payment["id"]]}


async def test_rule_change_at_same_price_releases(database: db.Db) -> None:
    coach = await _coach()
    detail = await _camp(coach)
    parent = await world.player("Camp Parent")
    junior = await _junior(parent, "Noah Camp")
    reg_id = await _held_card_reg(database, parent, detail["event"]["id"], detail["options"][0]["id"], junior["id"])
    payment = await _payment_for(reg_id)
    await db.db.query("UPDATE events SET late_refund_pct = 25 WHERE id = $1", [detail["event"]["id"]])
    live = await checkout_quote_svc.current_quote_for(database, payment["id"])
    assert live is not None
    stored = {**payment["quote_snapshot"], "version": payment["quote_version"]}
    assert live["totalCents"] == stored["totalCents"]
    check = check_money_quote(stored, live)
    assert (check["ok"], check["reason"]) == (False, "terms_changed")


async def test_last_spot_to_rival_while_holding_still_pays(database: db.Db, monkeypatch) -> None:
    coach = await _coach()
    detail = await _camp(coach, capacity=2)
    parent = await world.player("Camp Parent")
    junior = await _junior(parent, "Noah Camp")
    reg_id = await _held_card_reg(database, parent, detail["event"]["id"], detail["options"][0]["id"], junior["id"])
    payment = await _payment_for(reg_id)
    other_parent = await world.player("Other Parent")
    other_junior = await world.junior(other_parent, "Zed Other", 2015)
    await family_svc.register_family(
        database,
        other_parent,
        detail["event"]["id"],
        NewRegistration.model_validate({"option_id": detail["options"][0]["id"], "player_id": other_junior["id"], "photoConsent": True, "method": "card"}),
        "req_other",
        None,
    )
    live = await checkout_quote_svc.current_quote_for(database, payment["id"])
    assert live is not None
    stored = {**payment["quote_snapshot"], "version": payment["quote_version"]}
    assert check_money_quote(stored, live)["ok"] is True
    calls = await _spy(monkeypatch)
    await _settle(database, payment["id"], "camp_spot")
    assert (await _row(database, payment["id"]))["status"] == "succeeded"
    assert calls == {"captured": [payment["id"]], "released": []}
    [reg] = await db.db.query("SELECT status FROM event_registrations WHERE id = $1", [reg_id])
    assert reg["status"] == "confirmed"


async def test_double_complete_goes_through_once(database: db.Db, monkeypatch) -> None:
    coach = await _coach()
    detail = await _camp(coach)
    parent = await world.player("Camp Parent")
    junior = await _junior(parent, "Noah Camp")
    reg_id = await _held_card_reg(database, parent, detail["event"]["id"], detail["options"][0]["id"], junior["id"])
    [payment] = await db.db.query("SELECT id, checkout_session_id FROM payments WHERE registration_id = $1", [reg_id])
    calls = await _spy(monkeypatch)
    event = {
        "type": "checkout.completed",
        "paymentId": payment["id"],
        "paymentIntentId": "pi_dev_twice",
        "card": CARD,
        "sessionId": payment["checkout_session_id"],
    }
    assert await apply_processor_event(database, "evt_twice1", event, "dev") == "processed"
    assert await apply_processor_event(database, "evt_twice2", event, "dev") == "processed"
    rows = await db.db.query("SELECT status FROM payments WHERE registration_id = $1 AND status = 'succeeded'", [reg_id])
    assert len(rows) == 1
    assert calls == {"captured": [payment["id"]], "released": []}


async def test_reopen_after_change_stores_new_quote_and_expires_old(database: db.Db, monkeypatch) -> None:
    coach = await _coach()
    detail = await _camp(coach)
    parent = await world.player("Camp Parent")
    junior = await _junior(parent, "Noah Camp")
    reg_id = await _held_card_reg(database, parent, detail["event"]["id"], detail["options"][0]["id"], junior["id"])
    [first] = await db.db.query("SELECT id, checkout_session_id, quote_version FROM payments WHERE registration_id = $1", [reg_id])
    await db.db.query("UPDATE events SET late_refund_pct = 25 WHERE id = $1", [detail["event"]["id"]])
    expired: list[str] = []
    proc = await get_processor()

    async def _expire(session_id: str) -> None:
        expired.append(session_id)

    async def _fresh(req: dict) -> dict:
        return {"id": "cs_new_simulated", "url": "https://pay.test/cs_new_simulated"}

    monkeypatch.setattr(proc, "expire_checkout", _expire)
    monkeypatch.setattr(proc, "create_checkout", _fresh)

    url2, _repriced = await checkout_svc.registration_checkout_url(database, reg_id)
    assert url2 == "https://pay.test/cs_new_simulated"
    [second] = await db.db.query("SELECT quote_version, checkout_session_id FROM payments WHERE id = $1", [first["id"]])
    assert second["quote_version"] != first["quote_version"]
    assert second["checkout_session_id"] == "cs_new_simulated"
    assert expired == [first["checkout_session_id"]]


async def test_old_session_after_reopen_releases_and_keeps_payment(database: db.Db, monkeypatch) -> None:
    coach = await _coach()
    detail = await _camp(coach)
    parent = await world.player("Camp Parent")
    junior = await _junior(parent, "Noah Camp")
    reg_id = await _held_card_reg(database, parent, detail["event"]["id"], detail["options"][0]["id"], junior["id"])
    [first] = await db.db.query("SELECT id, checkout_session_id FROM payments WHERE registration_id = $1", [reg_id])
    await db.db.query("UPDATE payments SET checkout_session_id = 'cs_new_simulated' WHERE id = $1", [first["id"]])
    calls = await _spy(monkeypatch)
    old = {"type": "checkout.completed", "paymentId": first["id"], "paymentIntentId": "pi_dev_old", "card": CARD, "sessionId": first["checkout_session_id"]}
    assert await apply_processor_event(database, "evt_oldtab", old, "dev") == "processed"
    assert calls == {"captured": [], "released": [first["id"]]}
    assert (await _row(database, first["id"]))["status"] == "pending"
    [outcome] = await db.db.query("SELECT quote_outcome AS outcome FROM payments WHERE id = $1", [first["id"]])
    assert outcome["outcome"]["reason"] == "version_changed"
    stopped = (await _signup_view(database, parent, detail["event"]["id"], reg_id))["paymentStopped"]
    assert stopped is not None
    assert stopped["lines"] == ["Nothing was booked or charged."]
    new = {"type": "checkout.completed", "paymentId": first["id"], "paymentIntentId": "pi_dev_new", "card": CARD, "sessionId": "cs_new_simulated"}
    assert await apply_processor_event(database, "evt_newtab", new, "dev") == "processed"
    assert (await _row(database, first["id"]))["status"] == "succeeded"
    assert (await _signup_view(database, parent, detail["event"]["id"], reg_id))["paymentStopped"] is None


async def _signup_view(database: db.Db, parent: dict, event_id: str, reg_id: str) -> dict:
    event = await get_event_row(database, event_id)
    assert event is not None
    return await detail_svc.registration_detail(database, parent, reg_id, None, event)


async def test_stopped_deadline_lines_on_signup_detail(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    coach = await _coach()
    detail = await _camp(coach)
    parent = await world.player("Camp Parent")
    junior = await _junior(parent, "Noah Camp")
    reg_id = await _held_card_reg(database, parent, detail["event"]["id"], detail["options"][0]["id"], junior["id"])
    payment = await _payment_for(reg_id)
    clock.pin(clock.now() + timedelta(days=5))
    await _spy(monkeypatch)
    await _settle(database, payment["id"], "camp_stopped_lines")
    stopped = (await _signup_view(database, parent, detail["event"]["id"], reg_id))["paymentStopped"]
    assert stopped is not None
    assert stopped["reason"] == "hold_expired"
    assert stopped["lines"][0].startswith("Free cancelling ended ")
    assert stopped["lines"][-1] == "Nothing was booked or charged."
    assert (stopped["oldTotalCents"], stopped["newTotalCents"]) == (15000, 15000)


async def test_day_price_change_alone_pays_through(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    coach = await _coach()
    detail = await _camp(coach)
    await db.db.query("UPDATE events SET pricing_mode = 'per_day', price_per_day_cents = 10000 WHERE id = $1", [detail["event"]["id"]])
    parent = await world.player("Camp Parent")
    junior = await _junior(parent, "Noah Camp")
    reg_id = await _held_card_reg(database, parent, detail["event"]["id"], detail["options"][0]["id"], junior["id"])
    payment = await _payment_for(reg_id)
    await db.db.query("UPDATE events SET price_per_day_cents = 12000 WHERE id = $1", [detail["event"]["id"]])
    live = await checkout_quote_svc.current_quote_for(database, payment["id"])
    assert live is not None
    stored = {**payment["quote_snapshot"], "version": payment["quote_version"]}
    assert check_money_quote(stored, live)["ok"] is True
    calls = await _spy(monkeypatch)
    await _settle(database, payment["id"], "camp_dayprice")
    assert (await _row(database, payment["id"]))["status"] == "succeeded"
    assert calls == {"captured": [payment["id"]], "released": []}


async def test_stopped_clears_after_second_tap_pays(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    coach = await _coach()
    detail = await _camp(coach)
    parent = await world.player("Camp Parent")
    junior = await _junior(parent, "Noah Camp")
    reg_id = await _held_card_reg(database, parent, detail["event"]["id"], detail["options"][0]["id"], junior["id"])
    [payment] = await db.db.query("SELECT id, checkout_session_id FROM payments WHERE registration_id = $1", [reg_id])
    await db.db.query("UPDATE event_days SET starts_at = starts_at - interval '7 days', date = date - 7 WHERE event_id = $1", [detail["event"]["id"]])
    await _spy(monkeypatch)
    first = {
        "type": "checkout.completed",
        "paymentId": payment["id"],
        "paymentIntentId": "pi_dev_stop",
        "card": CARD,
        "sessionId": payment["checkout_session_id"],
    }
    assert await apply_processor_event(database, "evt_stop1", first, "dev") == "processed"
    assert (await _signup_view(database, parent, detail["event"]["id"], reg_id))["paymentStopped"] is not None
    assert await checkout_svc.registration_checkout_url(database, reg_id)
    [second] = await db.db.query("SELECT id, checkout_session_id FROM payments WHERE registration_id = $1 AND status = 'pending'", [reg_id])
    retry = {
        "type": "checkout.completed",
        "paymentId": second["id"],
        "paymentIntentId": "pi_dev_retry",
        "card": CARD,
        "sessionId": second["checkout_session_id"],
    }
    assert await apply_processor_event(database, "evt_stop2", retry, "dev") == "processed"
    assert (await _signup_view(database, parent, detail["event"]["id"], reg_id))["paymentStopped"] is None


async def test_stopped_price_lines_on_two_child_order(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    coach = await _coach()
    detail = await _camp(coach)
    parent = await world.player("Camp Parent")
    first = await _junior(parent, "Noah Camp")
    second = await _junior(parent, "Leo Camp")
    placed = await family_svc.register_family(
        database,
        parent,
        detail["event"]["id"],
        NewRegistration.model_validate(
            {
                "entries": [
                    {"player_id": first["id"], "option_id": detail["options"][0]["id"]},
                    {"player_id": second["id"], "option_id": detail["options"][0]["id"]},
                ],
                "photoConsent": True,
                "method": "card",
            }
        ),
        "req_test",
        None,
    )
    assert placed["order"]
    [lead] = await db.db.query("SELECT id FROM payments WHERE registration_id = $1", [placed["registrations"][0]["id"]])
    await db.db.query("UPDATE event_registrations SET price_cents = 16000 WHERE id = $1", [placed["registrations"][1]["id"]])
    await _spy(monkeypatch)
    await _settle(database, lead["id"], "camp_order_stop")
    summary = await orders_svc.order_summary(database, placed["order"]["id"])
    assert summary is not None
    stopped = summary["paymentStopped"]
    assert stopped is not None
    assert stopped["lines"] == ["It now costs $310, not $300.", "Nothing was booked or charged."]
    assert (stopped["oldTotalCents"], stopped["newTotalCents"]) == (30000, 31000)


async def test_stopped_hidden_from_coach_on_signup_and_order(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    coach = await _coach()
    detail = await _camp(coach)
    parent = await world.player("Camp Parent")
    first = await _junior(parent, "Noah Camp")
    second = await _junior(parent, "Leo Camp")
    placed = await family_svc.register_family(
        database,
        parent,
        detail["event"]["id"],
        NewRegistration.model_validate(
            {
                "entries": [
                    {"player_id": first["id"], "option_id": detail["options"][0]["id"]},
                    {"player_id": second["id"], "option_id": detail["options"][0]["id"]},
                ],
                "photoConsent": True,
                "method": "card",
            }
        ),
        "req_test",
        None,
    )
    [lead] = await db.db.query("SELECT id FROM payments WHERE registration_id = $1", [placed["registrations"][0]["id"]])
    await db.db.query("UPDATE event_registrations SET price_cents = 16000 WHERE id = $1", [placed["registrations"][1]["id"]])
    await _spy(monkeypatch)
    await _settle(database, lead["id"], "camp_coach_stop")
    view = await _signup_view(database, coach, detail["event"]["id"], placed["registrations"][0]["id"])
    assert view["paymentStopped"] is None
    assert view["order"] is not None
    assert view["order"]["paymentStopped"] is None
    family_view = await _signup_view(database, parent, detail["event"]["id"], placed["registrations"][0]["id"])
    assert family_view["order"] is not None
    assert family_view["order"]["paymentStopped"] is not None
