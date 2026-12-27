import logging
import re
from typing import get_args

import httpx
import pytest

from app.core import db
from app.core.ids import IdPrefix
from app.domains.bookings.schemas import NewBooking
from app.domains.bookings.service import booking as booking_svc
from app.domains.bookings.service import checkout as checkout_svc
from app.domains.settlement.service.settlement import apply_processor_event
from tests import world

MARK = "9876"
OUR_IDS = re.compile(r"\b(?:" + "|".join(get_args(IdPrefix.__value__)) + r")_[0-9a-f]{32}\b")


def _clean(text: str) -> None:
    assert '"brand"' not in text
    assert '"last4"' not in text
    said = OUR_IDS.sub("", text)
    assert MARK not in said
    assert "visa" not in said.lower()


@pytest.mark.parametrize(
    "leak",
    [
        '{"id":"bkg_8c5b029024934486bbd8b2d99ea2e492","card":"9876"}',
        '{"label":"Paid with card ending 9876"}',
        '{"method":"•••• 9876"}',
        '{"id":"pm_9876"}',
        '{"id":"ses_e0709876d2de48189f58570492e9366f9876"}',
        '{"text":"Visa"}',
        '{"brand":null}',
        '{"last4":null}',
    ],
)
def test_a_card_that_gets_out_is_caught(leak: str) -> None:
    with pytest.raises(AssertionError):
        _clean(leak)


def test_an_id_with_the_same_digits_is_no_card() -> None:
    _clean('{"id":"bkg_8c5b029024934486bbd8b2d99ea2e492","sessionId":"ses_e0709876d2de48189f58570492e9366f","priceCents":5500}')


async def test_no_card_data_leaves_the_server(api: httpx.AsyncClient, caplog: pytest.LogCaptureFixture) -> None:
    teacher = await world.coach()
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = 'acct_test' WHERE id = $1",
        [teacher["providerId"]],
    )
    parent = await world.player("Card Parent")
    junior = await world.junior(parent, "Card Kid", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    await db.db.query(
        "INSERT INTO payment_methods (id, user_id, processor, brand, last4, is_default) VALUES ('pm_old', $1, 'dev', 'visa', $2, true)",
        [parent["userId"], MARK],
    )
    group = await world.lesson(teacher, audience="juniors", capacity=4, priceCents=5500, methods=["card"])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [group["offering"]["id"]])
    from tests.api.people import on_the_phone

    mine = await on_the_phone(parent)
    done = await booking_svc.book(
        db.db, parent, NewBooking.model_validate({"sessionId": session["id"], "playerIds": [junior["id"]], "method": "card"}), "ord_nocard"
    )
    booking_id = done["booking"]["id"]
    await checkout_svc.booking_checkout_url(db.db, booking_id)
    [payment] = await db.db.query("SELECT id, checkout_session_id FROM payments WHERE booking_id = $1", [booking_id])
    caplog.clear()
    with caplog.at_level(logging.INFO):
        event = {
            "type": "checkout.completed",
            "paymentId": payment["id"],
            "paymentIntentId": "pi_dev_nocard",
            "card": {"id": "pm_new", "brand": "visa", "last4": MARK},
            "sessionId": payment["checkout_session_id"],
        }
        assert await apply_processor_event(db.db, "evt_nocard", event, "dev") == "processed"
        bodies = [
            (await api.get("/v1/payments", headers=mine)).text,
            (await api.get(f"/v1/bookings/{booking_id}", headers=mine)).text,
            (await api.get("/v1/money/ledger", headers=mine)).text,
        ]
    for body in bodies:
        _clean(body)
    [new] = await db.db.query("SELECT brand, last4 FROM payment_methods WHERE id = 'pm_new'")
    assert (new["brand"], new["last4"]) == (None, None)
    [old] = await db.db.query("SELECT brand, last4 FROM payment_methods WHERE id = 'pm_old'")
    assert (old["brand"], old["last4"]) == ("visa", MARK)
    logs = OUR_IDS.sub("", "\n".join(r.getMessage() for r in caplog.records))
    assert MARK not in logs
    assert "visa" not in logs.lower()
