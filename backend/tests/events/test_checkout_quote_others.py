import pytest

from app.core import db
from app.core.db import tx
from app.domains.connections.service import follows as follows_svc
from app.domains.events.service import checkout as checkout_svc
from app.domains.events.service import family as family_svc
from app.domains.events.service import invitations as invitations_svc
from app.domains.events.service import waitlist as waitlist_svc
from app.domains.events.service.signing_up import register_order
from app.domains.events.signup_schemas import NewRegistration
from app.domains.payments.service.stopped import payment_stopped_for
from tests import world
from tests.events.test_case8_last_spot import _camp, _coach, _held_card_reg, _payment_for, _settle, _spy


async def _coach_card_venmo() -> dict:
    coach = await _coach()
    await db.db.query("UPDATE providers SET venmo_handle = 'coachvenmo' WHERE id = $1", [coach["providerId"]])
    return coach


async def _blockers(database: db.Db, coach: dict, event_id: str, option_id: str, n: int) -> None:
    for i in range(n):
        parent = await world.player(f"Blocker {i}")
        junior = await world.junior(parent, f"Blocker Kid {i}", 2015)
        await family_svc.register_family(
            database,
            parent,
            event_id,
            NewRegistration.model_validate({"option_id": option_id, "player_id": junior["id"], "photoConsent": True, "method": "card"}),
            f"req_block_{i}",
            None,
        )


async def test_rival_signup_between_page_and_pay_still_pays(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    coach = await _coach_card_venmo()
    detail = await _camp(coach, capacity=12, methods=["card", "venmo"])
    event_id, option_id = detail["event"]["id"], detail["options"][0]["id"]
    await _blockers(database, coach, event_id, option_id, 6)
    parent = await world.player("Camp Parent")
    noah = await world.junior(parent, "Noah Camp", 2015)
    noah_reg = await _held_card_reg(database, parent, event_id, option_id, noah["id"])
    payment = await _payment_for(noah_reg)
    rival = await world.player("Rival Parent")
    rival_kid = await world.junior(rival, "Rival Kid", 2016)
    await family_svc.register_family(
        database,
        rival,
        event_id,
        NewRegistration.model_validate({"option_id": option_id, "player_id": rival_kid["id"], "photoConsent": True, "method": "venmo"}),
        "req_rival",
        None,
    )
    calls = await _spy(monkeypatch)
    await _settle(database, payment["id"], "rival-venmo")
    assert calls["captured"] == [payment["id"]] and calls["released"] == []
    [n] = await db.db.query("SELECT count(*)::int AS n FROM payments WHERE registration_id = $1 AND status = 'succeeded'", [noah_reg])
    assert n["n"] == 1
    [reg] = await db.db.query("SELECT status FROM event_registrations WHERE id = $1", [noah_reg])
    assert reg["status"] == "confirmed"


async def test_last_seat_to_rival_after_accepted_invite_still_pays(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    coach = await _coach()
    detail = await _camp(coach, capacity=2, methods=["card"])
    event_id, option_id = detail["event"]["id"], detail["options"][0]["id"]
    parent = await world.player("Camp Parent")
    noah = await world.junior(parent, "Noah Camp", 2015)
    await follows_svc.follow(db.db, parent, coach["userId"], "tap")
    await follows_svc.follow(db.db, coach, parent["userId"], "tap")
    async with tx() as t:
        await invitations_svc.invite_to_option(t, coach, {"eventId": event_id, "optionId": option_id, "playerId": noah["id"]})
    noah_reg = await _held_card_reg(database, parent, event_id, option_id, noah["id"])
    payment = await _payment_for(noah_reg)
    rival = await world.player("Rival Parent")
    rival_kid = await world.junior(rival, "Rival Kid", 2016)
    await family_svc.register_family(
        database,
        rival,
        event_id,
        NewRegistration.model_validate({"option_id": option_id, "player_id": rival_kid["id"], "photoConsent": True, "method": "card"}),
        "req_rival",
        None,
    )
    calls = await _spy(monkeypatch)
    await _settle(database, payment["id"], "rival-invite")
    assert calls["captured"] == [payment["id"]] and calls["released"] == []
    [reg] = await db.db.query("SELECT status FROM event_registrations WHERE id = $1", [noah_reg])
    assert reg["status"] == "confirmed"


async def test_two_children_with_rival_between_pay_both(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    coach = await _coach_card_venmo()
    detail = await _camp(coach, capacity=12, methods=["card", "venmo"])
    event_id, option_id = detail["event"]["id"], detail["options"][0]["id"]
    parent = await world.player("Camp Parent")
    noah = await world.junior(parent, "Noah Camp", 2015)
    leo = await world.junior(parent, "Leo Camp", 2016)
    async with tx() as t:
        placed = await register_order(
            t,
            parent,
            event_id,
            NewRegistration.model_validate(
                {
                    "entries": [
                        {"playerId": noah["id"], "optionId": option_id},
                        {"playerId": leo["id"], "optionId": option_id},
                    ],
                    "photoConsent": True,
                    "method": "card",
                }
            ),
            "req_order",
            None,
        )
    assert len(placed["paymentIds"]) == 2
    lead = placed["paymentIds"][0]
    url, _ = await checkout_svc.registration_order_checkout_url(database, placed["orderId"])
    assert url
    rival = await world.player("Rival Parent")
    rival_kid = await world.junior(rival, "Rival Kid", 2016)
    await family_svc.register_family(
        database,
        rival,
        event_id,
        NewRegistration.model_validate({"option_id": option_id, "player_id": rival_kid["id"], "photoConsent": True, "method": "venmo"}),
        "req_rival",
        None,
    )
    calls = await _spy(monkeypatch)
    await _settle(database, lead, "rival-order")
    assert calls["captured"] == [lead] and calls["released"] == []
    rows = await db.db.query("SELECT status FROM event_registrations WHERE id = ANY($1)", [placed["registrationIds"]])
    assert [r["status"] for r in rows] == ["confirmed", "confirmed"]


async def test_lapsed_hold_with_place_taken_says_last_spot(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    coach = await _coach()
    detail = await _camp(coach)
    event_id, option_id = detail["event"]["id"], detail["options"][0]["id"]
    parent = await world.player("Camp Parent")
    noah = await world.junior(parent, "Noah Camp", 2015)
    noah_reg = await _held_card_reg(database, parent, event_id, option_id, noah["id"])
    payment = await _payment_for(noah_reg)
    rival = await world.player("Rival Parent")
    rival_kid = await world.junior(rival, "Rival Kid", 2016)
    placed = await family_svc.register_family(
        database,
        rival,
        event_id,
        NewRegistration.model_validate({"option_id": option_id, "player_id": rival_kid["id"], "photoConsent": True, "method": "card"}),
        "req_rival",
        None,
    )
    assert placed["registration"]["status"] == "waitlisted"
    await waitlist_svc.admit_registration(db.db, placed["registration"]["id"])
    await db.db.query("UPDATE event_registrations SET hold_expires_at = now() - interval '1 hour' WHERE id = $1", [noah_reg])
    calls = await _spy(monkeypatch)
    await _settle(database, payment["id"], "lapsed-taken")
    assert calls["captured"] == [] and calls["released"] == [payment["id"]]
    [n] = await db.db.query("SELECT count(*)::int AS n FROM payments WHERE registration_id = $1 AND status = 'succeeded'", [noah_reg])
    assert n["n"] == 0
    [reg] = await db.db.query("SELECT status, payment_status AS ps FROM event_registrations WHERE id = $1", [noah_reg])
    stopped = await payment_stopped_for(database, "registration", noah_reg, reg["status"], reg["ps"])
    assert stopped is not None
    assert stopped["lines"] == ["The last spot was just taken.", "Nothing was booked or charged."]


async def test_price_change_while_page_open_still_refuses(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    coach = await _coach()
    detail = await _camp(coach)
    event_id, option_id = detail["event"]["id"], detail["options"][0]["id"]
    parent = await world.player("Camp Parent")
    noah = await world.junior(parent, "Noah Camp", 2015)
    noah_reg = await _held_card_reg(database, parent, event_id, option_id, noah["id"])
    payment = await _payment_for(noah_reg)
    await db.db.query("UPDATE event_registrations SET price_cents = 16000 WHERE id = $1", [noah_reg])
    calls = await _spy(monkeypatch)
    await _settle(database, payment["id"], "price-change")
    assert calls["captured"] == [] and calls["released"] == [payment["id"]]
    [reg] = await db.db.query("SELECT status, payment_status AS ps FROM event_registrations WHERE id = $1", [noah_reg])
    stopped = await payment_stopped_for(database, "registration", noah_reg, reg["status"], reg["ps"])
    assert stopped is not None
    assert stopped["lines"][0] == "It now costs $160, not $150."
