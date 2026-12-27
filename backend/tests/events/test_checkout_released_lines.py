import re

import pytest

from app.core import db
from app.core.db import tx
from app.domains.events.service import family as family_svc
from app.domains.events.service import waitlist as waitlist_svc
from app.domains.events.service.checkout import registration_order_checkout_url
from app.domains.events.service.signing_up import register_order
from app.domains.events.signup_schemas import NewRegistration
from app.domains.payments.service.stopped import payment_stopped_for
from tests import world
from tests.events.test_case8_last_spot import _camp, _coach, _held_card_reg, _payment_for, _settle, _spy


async def _release(database: db.Db, reg_id: str) -> None:
    await db.db.query("UPDATE event_registrations SET hold_expires_at = now() - interval '1 hour' WHERE id = $1", [reg_id])
    assert await waitlist_svc.expire_registration_holds(database) >= 1
    [reg] = await db.db.query("SELECT status FROM event_registrations WHERE id = $1", [reg_id])
    assert reg["status"] == "expired"


async def _rival_card(database: db.Db, event_id: str, option_id: str) -> str:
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
    return placed["registration"]["id"]


async def test_released_hold_without_room_says_last_spot(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    coach = await _coach()
    detail = await _camp(coach)
    event_id, option_id = detail["event"]["id"], detail["options"][0]["id"]
    parent = await world.player("Camp Parent")
    noah = await world.junior(parent, "Noah Camp", 2015)
    noah_reg = await _held_card_reg(database, parent, event_id, option_id, noah["id"])
    payment = await _payment_for(noah_reg)
    rival_reg = await _rival_card(database, event_id, option_id)
    [rival] = await db.db.query("SELECT status FROM event_registrations WHERE id = $1", [rival_reg])
    assert rival["status"] == "waitlisted"
    await waitlist_svc.admit_registration(db.db, rival_reg)
    await _release(database, noah_reg)
    calls = await _spy(monkeypatch)
    await _settle(database, payment["id"], "released-taken")
    assert calls["captured"] == [] and calls["released"] == [payment["id"]]
    [reg] = await db.db.query("SELECT status, payment_status AS ps FROM event_registrations WHERE id = $1", [noah_reg])
    stopped = await payment_stopped_for(database, "registration", noah_reg, reg["status"], reg["ps"])
    assert stopped is not None
    assert stopped["lines"] == ["The last spot was just taken.", "Nothing was booked or charged."]


async def test_released_hold_with_room_names_hold_time(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    coach = await _coach()
    detail = await _camp(coach, capacity=12, methods=["card"])
    event_id, option_id = detail["event"]["id"], detail["options"][0]["id"]
    parent = await world.player("Camp Parent")
    noah = await world.junior(parent, "Noah Camp", 2015)
    noah_reg = await _held_card_reg(database, parent, event_id, option_id, noah["id"])
    payment = await _payment_for(noah_reg)
    await _rival_card(database, event_id, option_id)
    await _release(database, noah_reg)
    calls = await _spy(monkeypatch)
    await _settle(database, payment["id"], "released-room")
    assert calls["captured"] == [] and calls["released"] == [payment["id"]]
    [reg] = await db.db.query("SELECT status, payment_status AS ps FROM event_registrations WHERE id = $1", [noah_reg])
    stopped = await payment_stopped_for(database, "registration", noah_reg, reg["status"], reg["ps"])
    assert stopped is not None
    assert len(stopped["lines"]) == 2 and stopped["lines"][1] == "Nothing was booked or charged."
    assert re.fullmatch(r"Your spot was held until \d{1,2}:\d{2} [AP]M\.", stopped["lines"][0]), stopped["lines"]


async def test_order_with_one_released_hold_says_last_spot(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    coach = await _coach()
    detail = await _camp(coach, capacity=2, methods=["card"])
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
    lead = placed["paymentIds"][0]
    url, _ = await registration_order_checkout_url(database, placed["orderId"])
    assert url
    [noah_row] = await db.db.query("SELECT id FROM event_registrations WHERE id = ANY($1) AND player_id = $2", [placed["registrationIds"], noah["id"]])
    noah_reg = noah_row["id"]
    await db.db.query("UPDATE event_registrations SET status = 'expired', hold_expires_at = NULL, offer_expires_at = NULL WHERE id = $1", [noah_reg])
    await _rival_card(database, event_id, option_id)
    calls = await _spy(monkeypatch)
    await _settle(database, lead, "released-order")
    assert calls["captured"] == [] and calls["released"] == [lead]
    rows = await db.db.query("SELECT id, status FROM event_registrations WHERE id = ANY($1)", [placed["registrationIds"]])
    assert sorted(r["status"] for r in rows) == ["expired", "held"]
    [reg] = await db.db.query("SELECT status, payment_status AS ps FROM event_registrations WHERE id = $1", [noah_reg])
    stopped = await payment_stopped_for(database, "registration", noah_reg, reg["status"], reg["ps"])
    assert stopped is not None
    assert stopped["lines"] == ["The last spot was just taken.", "Nothing was booked or charged."]
