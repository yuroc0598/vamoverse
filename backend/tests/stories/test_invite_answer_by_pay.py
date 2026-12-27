from datetime import datetime, timedelta

import httpx
import pytest

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import business_at
from tests.stories.test_camp_billed_freeze import _coach
from tests.stories.test_camp_invites import _connect
from tests.stories.test_invite_after_deadline import _invite, _iso, _setup


async def _reg_and_payment(event_id: str, player_id: str) -> tuple[dict, dict]:
    [reg] = await db.db.query(
        'SELECT id, status, offer_expires_at AS "offer" FROM event_registrations WHERE event_id = $1 AND player_id = $2', [event_id, player_id]
    )
    [payment] = await db.db.query(
        'SELECT id, status, amount_cents AS "amount", refund_requested_cents AS "refunded" FROM payments WHERE registration_id = $1', [reg["id"]]
    )
    return reg, payment


@pytest.mark.parametrize("who", ["individual", "family"])
async def test_claim_before_expiry_pay_after_is_refunded(api: httpx.AsyncClient, database: db.Db, who: str) -> None:
    _, alex, phone, noah, leo, event_id, option_id, _ = await _setup(api)
    kids = [noah["id"]] if who == "individual" else [noah["id"], leo["id"]]
    sent = None
    for kid in kids:
        sent = await _invite(api, alex, event_id, option_id, kid)
    assert sent is not None
    offer = datetime.fromisoformat(sent["expiresAt"])
    business_at(_iso(offer - timedelta(seconds=60)))
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**phone, "Idempotency-Key": f"latepay-{who}-{event_id}"},
        json={"entries": [{"playerId": kid, "optionId": option_id} for kid in kids], "photoConsent": True, "method": "card"},
    )
    assert made.status_code == 201, made.text[:300]
    for kid in kids:
        [reg] = await db.db.query('SELECT status, offer_expires_at AS "offer" FROM event_registrations WHERE event_id = $1 AND player_id = $2', [event_id, kid])
        assert reg["status"] == "held"
        assert reg["offer"] is not None
    business_at(_iso(offer + timedelta(seconds=60)))
    for kid in kids:
        _, payment = await _reg_and_payment(event_id, kid)
        assert (await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment["id"]})).is_success
        reg, paid = await _reg_and_payment(event_id, kid)
        assert reg["status"] == "expired"
        assert paid["status"] == "canceled"
        assert paid["refunded"] == 0
        assert (await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment["id"]})).is_success
        retry, _ = await _reg_and_payment(event_id, kid)
        assert retry["status"] == "expired"


async def test_pay_exactly_at_expiry_is_refused(api: httpx.AsyncClient, database: db.Db) -> None:
    _, alex, phone, noah, _, event_id, option_id, _ = await _setup(api)
    sent = await _invite(api, alex, event_id, option_id, noah["id"])
    offer = datetime.fromisoformat(sent["expiresAt"])
    business_at(_iso(offer - timedelta(seconds=60)))
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**phone, "Idempotency-Key": f"edge-{event_id}"},
        json={"entries": [{"playerId": noah["id"], "optionId": option_id}], "photoConsent": True, "method": "card"},
    )
    assert made.status_code == 201, made.text[:300]
    business_at(_iso(offer))
    _, payment = await _reg_and_payment(event_id, noah["id"])
    assert (await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment["id"]})).is_success
    reg, paid = await _reg_and_payment(event_id, noah["id"])
    assert reg["status"] == "expired"
    assert paid["status"] == "canceled"
    assert paid["refunded"] == 0


async def test_ordinary_hold_pays_unchanged(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, alex = await _coach(api)
    dave = await world.player("Dave Kim")
    noah = await world.junior(dave, "Noah Kim", 2015)
    phone = await on_the_phone(dave)
    await _connect(api, alex, phone, noah["id"])
    camp = await world.camp(
        teacher,
        methods=["card"],
        audience="juniors",
        schedule={"startDate": world.in_days(9), "endDate": world.in_days(11), "startTime": "09:00", "endTime": "12:00"},
        refund={"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        options=[{"label": "Whole camp", "priceCents": 15000}],
    )
    event_id, option_id = camp["event"]["id"], camp["options"][0]["id"]
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**phone, "Idempotency-Key": f"plain-{event_id}"},
        json={"entries": [{"playerId": noah["id"], "optionId": option_id}], "photoConsent": True, "method": "card"},
    )
    assert made.status_code == 201, made.text[:300]
    [reg] = await db.db.query('SELECT status, offer_expires_at AS "offer" FROM event_registrations WHERE event_id = $1', [event_id])
    assert (reg["status"], reg["offer"]) == ("held", None)
    [payment] = await db.db.query("SELECT id FROM payments WHERE registration_id = (SELECT id FROM event_registrations WHERE event_id = $1)", [event_id])
    assert (await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment["id"]})).is_success
    [paid] = await db.db.query("SELECT status FROM event_registrations WHERE event_id = $1", [event_id])
    assert paid["status"] == "confirmed"
