from uuid import uuid4

import httpx
import pytest

from app.core import db as _db
from app.domains.events.service import checkout as _checkout
from tests import world as _world
from tests.api.people import on_the_phone
from tests.stories import money
from tests.stories import people as _people
from tests.stories.conftest import keyed


async def test_quote_missing_event_or_option_is_404(api: httpx.AsyncClient) -> None:
    _teacher, _headers, maya, event_id, option_id, _reg = await money.camp_world(api, methods=["venmo"])
    [player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [maya["userId"]])
    base = keyed(await on_the_phone(maya))
    body = {"playerIds": [player["id"]]}
    assert (await api.post(f"/v1/events/evt_missing/options/{option_id}/quote", headers=base, json=body)).status_code == 404
    assert (await api.post(f"/v1/events/{event_id}/options/opt_missing/quote", headers=base, json=body)).status_code == 404
    good = await api.post(f"/v1/events/{event_id}/options/{option_id}/quote", headers=base, json=body)
    assert good.status_code == 200, good.text[:200]
    assert good.json()["payOptions"][0]["totalCents"] == 40000
    assert good.json()["playerCount"] == 1


async def test_event_signup_pay_and_banner(api: httpx.AsyncClient) -> None:
    teacher, _headers, maya, _event_id, _option_id, reg_id = await money.camp_world(api, methods=["venmo", "cash"])
    detail = (await api.get(f"/v1/registrations/{reg_id}", headers=keyed(await on_the_phone(maya)))).json()
    assert detail["howToPay"]["method"] == "venmo"
    assert detail["howToPay"]["amountCents"] == 40000
    assert detail["howToPay"]["cash"] is True
    assert detail["howToPay"]["canMarkSent"] is True
    assert detail["payByCard"] is None
    sent = await api.post(f"/v1/registrations/{reg_id}/mark-sent", headers=keyed(await on_the_phone(maya)), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    assert sent.json()["howToPay"]["sent"]["method"] == "venmo"
    _ = teacher


async def test_reg_checkout_guards(api: httpx.AsyncClient) -> None:

    _teacher, _headers, maya, _event, _option, reg_id = await money.camp_world(api, methods=["venmo"])
    sent = await api.post(f"/v1/registrations/{reg_id}/mark-sent", headers=keyed(await on_the_phone(maya)), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    base = keyed(await on_the_phone(maya))
    missing = await api.post("/v1/registrations/reg_missing/checkout", headers=base, json={})
    assert missing.status_code == 404
    paid = await api.post(f"/v1/registrations/{reg_id}/checkout", headers=base, json={})
    assert paid.status_code == 409
    assert paid.json()["error"]["details"]["reason"] == "not_payable"


async def test_failed_checkout_reopens_fresh_payment(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, card=True)
    made = await _world.camp(teacher, methods=["card"], audience="juniors", options=[{"label": "Whole camp", "priceCents": 24000}])
    event_id = made["event"]["id"]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [event_id])
    dave = await _world.player("Dave Kim")
    kid = await _world.junior(dave, "Mia Kim", _world.current_year() - 10)
    await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"optionId": option["id"], "playerId": kid["id"], "photoConsent": True, "method": "card"},
    )
    assert signed.status_code in (200, 201), signed.text[:300]
    [reg] = await _db.db.query("SELECT id FROM event_registrations WHERE event_id = $1 AND player_id = $2", [event_id, kid["id"]])
    [dead] = await _db.db.query("SELECT id FROM payments WHERE registration_id = $1 AND status = 'pending'", [reg["id"]])
    await _db.db.query("UPDATE payments SET status = 'failed' WHERE id = $1", [dead["id"]])
    reopened = await api.post(f"/v1/registrations/{reg['id']}/checkout", headers=keyed(await on_the_phone(dave)), json={})
    assert reopened.status_code == 200, reopened.text[:200]
    [fresh] = await _db.db.query("SELECT id FROM payments WHERE registration_id = $1 AND status = 'pending'", [reg["id"]])
    assert fresh["id"] != dead["id"]
    _ = teacher


async def test_reopened_order_checkout_expires_the_stale_one(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:

    expired: list[str] = []

    async def _expire(session_ids: list[str]) -> None:
        expired.extend(session_ids)

    monkeypatch.setattr(_checkout, "expire_checkouts", _expire)

    teacher = await money.coach(api, card=True)
    made = await _world.camp(teacher, methods=["card"], audience="juniors", options=[{"label": "Whole camp", "priceCents": 24000}])
    event_id = made["event"]["id"]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [event_id])
    dave = await _world.player("Dave Kim")
    kids = [await _world.junior(dave, name, _world.current_year() - 10) for name in ("Mia Kim", "Leo Kim")]
    for kid in kids:
        await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"entries": [{"playerId": kid["id"], "optionId": option["id"]} for kid in kids], "photoConsent": True, "method": "card"},
    )
    assert signed.status_code in (200, 201), signed.text[:300]
    order_id = signed.json()["order"]["id"]
    [mia_reg, _leo_reg] = [r["id"] for r in signed.json()["registrations"]]
    first = await api.post(f"/v1/registrations/{mia_reg}/checkout", headers=keyed(await on_the_phone(dave)), json={})
    assert first.status_code == 200, first.text[:200]
    old_payments = await _db.db.query("SELECT id FROM payments WHERE order_id = $1 AND status = 'pending'", [order_id])
    assert len(old_payments) == 2
    await _db.db.query("UPDATE payments SET amount_cents = amount_cents + 100 WHERE id = $1", [old_payments[0]["id"]])
    again = await api.post(f"/v1/registrations/{mia_reg}/checkout", headers=keyed(await on_the_phone(dave)), json={})
    assert again.status_code == 200, again.text[:200]
    stale = await _db.db.query("SELECT id, status FROM payments WHERE id = ANY($1)", [[p["id"] for p in old_payments]])
    assert stale and all(p["status"] != "pending" for p in stale)
    sessions = await _db.db.query("SELECT checkout_session_id AS s FROM payments WHERE id = ANY($1)", [[p["id"] for p in old_payments]])
    assert expired and all(row["s"] in expired for row in sessions if row["s"])
    _ = _people
    _ = teacher


async def test_public_event_held_banner(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex", card=True)
    made = await _world.camp(teacher, title="Junior Camp", methods=["card", "venmo"], audience="juniors", options=[{"label": "Only", "priceCents": 10000}])
    event_id = made["event"]["id"]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [event_id])
    dave = await _world.player("Dave Kim")
    kid = await _world.junior(dave, "Leo Kim", _world.current_year() - 10)
    await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    held = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"optionId": option["id"], "playerId": kid["id"], "photoConsent": True, "method": "card"},
    )
    assert held.status_code in (200, 201), held.text[:200]
    [reg] = await _db.db.query("SELECT status FROM event_registrations WHERE event_id = $1 AND player_id = $2", [event_id, kid["id"]])
    assert reg["status"] == "held"
    page = await api.get(f"/v1/events/{event_id}", headers=keyed(await on_the_phone(dave)))
    assert page.status_code == 200, page.text[:200]
    mine = [r for r in page.json().get("myRegistrations", []) if r.get("status") == "held"]
    assert mine
    [leo] = [p for p in page.json().get("family", []) if p.get("displayName") == "Leo Kim"]
    assert leo["attend"] == "signed_up"
    assert leo["state"] == "held"
    assert "pay" in leo["attendText"].lower()
    _ = teacher


async def test_pay_balance_checkout_guards(api: httpx.AsyncClient) -> None:
    teacher, _headers, maya, _event, _option, reg_id = await money.camp_world(api, methods=["venmo", "card"])
    auth = keyed(await on_the_phone(maya))
    missing = await api.post("/v1/registrations/reg_missing/pay-balance", headers=auth, json={})
    assert missing.status_code == 404
    ok = await api.post(f"/v1/registrations/{reg_id}/pay-balance", headers=auth, json={})
    assert ok.status_code == 200, ok.text[:200]
    assert ok.json()["checkoutUrl"].startswith("http")
    ok2 = await api.post(f"/v1/registrations/{reg_id}/pay-balance", headers=keyed(await on_the_phone(maya)), json={})
    assert ok2.status_code == 200, ok2.text[:200]
    assert ok2.json()["checkoutUrl"] == ok.json()["checkoutUrl"]
    ok2 = await api.post(f"/v1/registrations/{reg_id}/pay-balance", headers=keyed(await on_the_phone(maya)), json={})
    assert ok2.status_code == 200, ok2.text[:200]
    assert ok2.json()["checkoutUrl"] == ok.json()["checkoutUrl"]
    sent = await api.post(f"/v1/registrations/{reg_id}/mark-sent", headers=keyed(await on_the_phone(maya)), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    paid = await api.post(f"/v1/registrations/{reg_id}/pay-balance", headers=keyed(await on_the_phone(maya)), json={})
    assert paid.status_code == 409
    assert paid.json()["error"]["details"]["reason"] == "claim_pending"

    dave = await _world.player("Dave Kim")
    [dave_player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [dave["userId"]])
    [opt] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [_event])
    held = await api.post(
        f"/v1/events/{_event}/registrations",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"optionId": opt["id"], "playerId": dave_player["id"], "photoConsent": True, "method": "card"},
    )
    assert held.status_code in (200, 201), held.text[:200]
    [dave_reg] = await _db.db.query("SELECT id FROM event_registrations WHERE event_id = $1 AND player_id = $2", [_event, dave_player["id"]])
    checkout = await api.post(f"/v1/registrations/{dave_reg['id']}/checkout", headers=keyed(await on_the_phone(dave)), json={})
    assert checkout.status_code == 200, checkout.text[:200]
    await _people.pay_checkout(api, checkout.json()["checkoutUrl"])
    done = await api.post(f"/v1/registrations/{dave_reg['id']}/pay-balance", headers=keyed(await on_the_phone(dave)), json={})
    assert done.status_code == 409
    assert done.json()["error"]["details"]["reason"] == "nothing_owed"
    fix = await api.post(
        f"/v1/host/registrations/{dave_reg['id']}/change-paid",
        headers={**keyed(await on_the_phone(teacher)), "Idempotency-Key": uuid4().hex},
        json={"method": "venmo"},
    )
    assert fix.status_code == 409
    assert fix.json()["error"]["details"]["reason"] == "not_paid_outside"


async def test_pay_balance_coach_cannot_take_cards(api: httpx.AsyncClient) -> None:
    teacher, _headers, maya, _event, _option, reg_id = await money.camp_world(api, methods=["card", "venmo"])
    await _db.db.query("UPDATE providers SET charges_enabled = false WHERE id = $1", [teacher["providerId"]])
    denied = await api.post(f"/v1/registrations/{reg_id}/pay-balance", headers=keyed(await on_the_phone(maya)), json={})
    assert denied.status_code == 409
    assert denied.json()["error"]["details"]["reason"] == "coach_cannot_take_cards"


async def test_order_balance_coach_cannot_take_cards(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, card=True)
    made = await _world.camp(teacher, methods=["card", "venmo"], audience="juniors", options=[{"label": "Whole camp", "priceCents": 24000}])
    event_id = made["event"]["id"]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [event_id])
    dave = await _world.player("Dave Kim")
    kids = [await _world.junior(dave, name, _world.current_year() - 10) for name in ("Mia Kim", "Leo Kim")]
    for kid in kids:
        await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"entries": [{"playerId": kid["id"], "optionId": option["id"]} for kid in kids], "photoConsent": True, "method": "venmo"},
    )
    assert signed.status_code in (200, 201), signed.text[:300]
    [reg] = [r["id"] for r in signed.json()["registrations"][:1]]
    await _db.db.query("UPDATE providers SET charges_enabled = false WHERE id = $1", [teacher["providerId"]])
    denied = await api.post(f"/v1/registrations/{reg}/pay-balance", headers=keyed(await on_the_phone(dave)), json={})
    assert denied.status_code == 409
    assert denied.json()["error"]["details"]["reason"] == "coach_cannot_take_cards"
    _ = teacher


async def test_release_held_spot(api: httpx.AsyncClient) -> None:

    _teacher, _headers, maya, event_id, option_id, _reg = await money.camp_world(api, methods=["card", "venmo"])
    [player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [maya["userId"]])
    dave = await _world.player("Dave Kim")
    [dave_player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [dave["userId"]])
    held = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"optionId": option_id, "playerId": dave_player["id"], "photoConsent": True, "method": "card"},
    )
    assert held.status_code in (200, 201), held.text[:200]
    [held_reg] = await _db.db.query("SELECT id FROM event_registrations WHERE event_id = $1 AND player_id = $2", [event_id, dave_player["id"]])
    assert held_reg is not None
    stranger = await api.post(
        f"/v1/registrations/{held_reg['id']}/release-checkout",
        headers={**keyed(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex},
        json={},
    )
    assert stranger.status_code == 404
    let_go = await api.post(
        f"/v1/registrations/{held_reg['id']}/release-checkout",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={},
    )
    assert let_go.status_code == 200, let_go.text[:200]
    [row] = await _db.db.query("SELECT status FROM event_registrations WHERE id = $1", [held_reg["id"]])
    assert row["status"] == "expired"
    again = await api.post(
        f"/v1/registrations/{held_reg['id']}/release-checkout",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={},
    )
    assert again.status_code == 409
    assert again.json()["error"]["details"]["reason"] == "not_held"
    _ = player


async def test_quotes_order_event_lines(api: httpx.AsyncClient) -> None:
    _teacher, _headers, maya, event_id, option_id, _reg = await money.camp_world(api, methods=["venmo"])
    [player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [maya["userId"]])
    quoted = await api.post(
        "/v1/quotes",
        headers=keyed(await on_the_phone(maya)),
        json={"eventId": event_id, "entries": [{"playerId": player["id"], "optionId": option_id}]},
    )
    assert quoted.status_code == 200, quoted.text[:200]
    assert quoted.json()["totalCents"] == 40000
    assert quoted.json()["lines"][0]["amountText"] == "$400"
    missing = await api.post(
        "/v1/quotes", headers=keyed(await on_the_phone(maya)), json={"eventId": "evt_missing", "entries": [{"playerId": player["id"], "optionId": option_id}]}
    )
    assert missing.status_code == 404
    empty = await api.post("/v1/quotes", headers=keyed(await on_the_phone(maya)), json={"eventId": event_id, "entries": []})
    assert empty.status_code in (400, 422)
