from datetime import datetime
from uuid import uuid4

import httpx
import pytest

from app.core import db as _db
from app.core.errors import AppError
from app.domains.events.service import waitlist as _waitlist
from app.domains.events.service.waitlist import _expire_hold, expire_registration_holds, freed_spot_text
from app.domains.payments.service import account, core, holds, orders
from app.domains.payments.service.quote_core import build_money_quote
from tests import world as _world
from tests.api.people import on_the_phone
from tests.stories import money
from tests.stories import people as _people
from tests.stories.conftest import keyed


async def test_core_missing_rows_are_404(api: httpx.AsyncClient, database: _db.Db) -> None:
    quote = build_money_quote({"totalCents": 4000, "refundCents": 0, "terms": "Pay now", "deadlineMs": None})
    for run, want in [
        (lambda: core._provider_plan(database, "pro_missing"), "Coach not found."),
        (lambda: core.customer_for(database, "usr_missing"), "Account not found."),
        (
            lambda: core.open_checkout(
                database,
                "pay_missing",
                description="x",
                success_url="http://example.test/ok",
                cancel_url="http://example.test/no",
                expires_at=datetime(2030, 1, 1),
                quote=quote,
            ),
            "Payment not found.",
        ),
    ]:
        try:
            await run()
            raise AssertionError(f"want 404 for {want}")
        except AppError as error:
            assert error.code == "not_found", error
            assert error.message == want, error.message


async def test_order_summary_empty(api: httpx.AsyncClient, database: _db.Db) -> None:
    assert await orders.order_summary(database, None) is None
    assert await orders.order_summary(database, "ord_missing") is None


async def test_missing_provider_row_is_404(api: httpx.AsyncClient, database: _db.Db) -> None:

    try:
        await account._provider_row(database, "pro_missing")
        raise AssertionError("want 404")
    except AppError as error:
        assert error.code == "not_found"
        assert error.message == "Coach not found."


async def test_held_notice_kid_text(api: httpx.AsyncClient, database: _db.Db) -> None:

    teacher = await money.coach(api, name="Coach Alex", card=True)
    made = await _world.camp(teacher, title="Junior Camp", methods=["card", "venmo"], audience="juniors", options=[{"label": "Only", "priceCents": 10000}])
    event_id = made["event"]["id"]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [event_id])
    dave = await _world.player("Dave Kim")
    kid = await _world.junior(dave, "Leo Kim", _world.current_year() - 10)
    await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"optionId": option["id"], "playerId": kid["id"], "photoConsent": True, "method": "card"},
    )
    assert signed.status_code in (200, 201), signed.text[:200]
    [reg] = await _db.db.query(
        "SELECT r.id, r.hold_expires_at AS exp, e.timezone FROM event_registrations r JOIN events e ON e.id = r.event_id "
        "WHERE r.event_id = $1 AND player_id = $2",
        [event_id, kid["id"]],
    )
    notice = await holds.held_for(database, "registration_id", reg["id"], reg["exp"], reg["timezone"], "Leo")
    assert notice is not None
    assert notice["text"].startswith("Pay $103.30 by card to keep Leo’s spot (until ")


async def test_booking_order_manager_is_provider_scoped(api: httpx.AsyncClient) -> None:

    coach_a = await money.coach(api, name="Coach Al")
    dave = await _world.player("Dave Kim")
    [payer] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [dave["userId"]])
    order_id = f"ord_{uuid4().hex[:12]}"
    await _db.db.query(
        "INSERT INTO orders (id, payer_user_id, provider_id, kind, request_id, pay_method) VALUES ($1, $2, $3, 'booking', $4, 'venmo')",
        [order_id, dave["userId"], coach_a["providerId"], f"req_{uuid4().hex[:12]}"],
    )
    coach_b = await money.coach(api, name="Coach Bo")
    denied = await api.post(f"/v1/orders/{order_id}/mark-paid", headers=keyed(await on_the_phone(coach_b)), json={})
    assert denied.status_code == 404
    assert denied.json()["error"]["message"] == "Booking not found."
    _ = payer


async def test_orphan_event_order_has_no_manager(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, name="Coach Alex", card=True)
    order_id = f"ord_{uuid4().hex[:12]}"
    await _db.db.query(
        "INSERT INTO orders (id, payer_user_id, provider_id, kind, request_id, pay_method) VALUES ($1, $2, $3, 'event', $4, 'card')",
        [order_id, teacher["userId"], teacher["providerId"], f"req_{uuid4().hex[:12]}"],
    )
    denied = await api.post(f"/v1/orders/{order_id}/mark-paid", headers=keyed(await on_the_phone(teacher)), json={"method": "cash"})
    assert denied.status_code == 404
    assert denied.json()["error"]["message"] == "Sign-up not found."
    _ = teacher


async def test_mark_sent_on_paid_order_says_nothing_owed(api: httpx.AsyncClient) -> None:

    teacher = await money.coach(api, card=True)
    made = await _world.camp(teacher, methods=["card"], audience="juniors", options=[{"label": "Whole camp", "priceCents": 24000}])
    event_id = made["event"]["id"]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [event_id])
    dave = await _world.player("Dave Kim")
    kids = [await _world.junior(dave, name, 2016) for name in ("Mia Kim", "Leo Kim")]
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"entries": [{"playerId": kid["id"], "optionId": option["id"]} for kid in kids], "photoConsent": True, "method": "card"},
    )
    assert signed.status_code in (200, 201), signed.text[:300]
    order_id = signed.json()["order"]["id"]
    [reg] = await _db.db.query("SELECT id FROM event_registrations WHERE order_id = $1 LIMIT 1", [order_id])
    checkout = await api.post(f"/v1/registrations/{reg['id']}/checkout", headers=keyed(await on_the_phone(dave)), json={})
    assert checkout.status_code == 200, checkout.text[:200]
    await _people.pay_checkout(api, checkout.json()["checkoutUrl"])
    sent = await api.post(
        f"/v1/orders/{order_id}/mark-sent", headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex}, json={"method": "venmo"}
    )
    assert sent.status_code == 409
    assert sent.json()["error"]["details"]["reason"] == "nothing_owed"
    paid = await api.post(f"/v1/orders/{order_id}/mark-paid", headers=keyed(await on_the_phone(teacher)), json={"method": "cash"})
    assert paid.status_code == 409
    assert paid.json()["error"]["details"]["reason"] == "nothing_owed"


async def test_freed_text_absent_without_a_spot_change(api: httpx.AsyncClient, database: _db.Db) -> None:

    teacher = await money.coach(api, card=True)
    made = await _world.camp(teacher, methods=["card"], audience="juniors", options=[{"label": "Whole camp", "priceCents": 24000}])
    event_id = made["event"]["id"]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [event_id])
    dave = await _world.player("Dave Kim")
    kid = await _world.junior(dave, "Mia Kim", 2016)
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"optionId": option["id"], "playerId": kid["id"], "photoConsent": True, "method": "card"},
    )
    assert signed.status_code in (200, 201), signed.text[:300]
    [reg] = await _db.db.query("SELECT id, status FROM event_registrations WHERE event_id = $1 AND player_id = $2", [event_id, kid["id"]])
    assert reg["status"] == "held"
    await _expire_hold(reg["id"], [])
    [kept] = await _db.db.query("SELECT status FROM event_registrations WHERE id = $1", [reg["id"]])
    assert kept["status"] == "held"
    await _db.db.query("UPDATE event_registrations SET hold_expires_at = now() - interval '1 hour' WHERE id = $1", [reg["id"]])
    due = await expire_registration_holds(_db.db)
    assert due == 1
    [gone] = await _db.db.query("SELECT status FROM event_registrations WHERE id = $1", [reg["id"]])
    assert gone["status"] == "expired"
    tiny = await _world.camp(
        teacher, title="Tiny Camp", methods=["venmo"], capacity=1, audience="juniors", options=[{"label": "Only", "priceCents": 10000, "capacity": 1}]
    )
    tiny_id = tiny["event"]["id"]
    [tiny_option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [tiny_id])
    sam = await _world.player("Sam Lee")
    sam_kids = [await _world.junior(sam, name, 2016) for name in ("Zoe Lee", "Max Lee", "Amy Lee")]
    for junior in sam_kids:
        drop = await api.post(
            f"/v1/events/{tiny_id}/registrations",
            headers={**keyed(await on_the_phone(sam)), "Idempotency-Key": uuid4().hex},
            json={"optionId": tiny_option["id"], "playerId": junior["id"], "photoConsent": True, "method": "venmo"},
        )
        assert drop.status_code in (200, 201), drop.text[:300]
    [third] = await _db.db.query("SELECT id FROM event_registrations WHERE event_id = $1 AND player_id = $2", [tiny_id, sam_kids[2]["id"]])
    left = await api.post(f"/v1/registrations/{third['id']}/cancel", headers=keyed(await on_the_phone(sam)), json={})
    assert left.status_code == 200, left.text[:200]
    [event_row] = await _db.db.query("SELECT * FROM events WHERE id = $1", [tiny_id])
    [third_full] = await _db.db.query("SELECT * FROM event_registrations WHERE id = $1", [third["id"]])
    assert third_full["status"] == "cancelled"
    assert await freed_spot_text(_db.db, dict(event_row), dict(third_full)) is None
    _ = teacher
    _ = database


async def test_due_order_holds_expire_together(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:

    seen: list[str] = []
    real_cancel = _waitlist.cancel_pending_checkouts

    async def _spy(t, registration_id: str) -> list[str]:
        seen.append(registration_id)
        return await real_cancel(t, registration_id)

    monkeypatch.setattr(_waitlist, "cancel_pending_checkouts", _spy)

    teacher = await money.coach(api, card=True)
    made = await _world.camp(teacher, methods=["card"], audience="juniors", options=[{"label": "Whole camp", "priceCents": 24000}])
    event_id = made["event"]["id"]
    [option] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [event_id])
    dave = await _world.player("Dave Kim")
    kids = [await _world.junior(dave, name, 2016) for name in ("Mia Kim", "Leo Kim")]
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"entries": [{"playerId": kid["id"], "optionId": option["id"]} for kid in kids], "photoConsent": True, "method": "card"},
    )
    assert signed.status_code in (200, 201), signed.text[:300]
    order_id = signed.json()["order"]["id"]
    [first_reg] = await _db.db.query("SELECT id FROM event_registrations WHERE order_id = $1 ORDER BY order_position LIMIT 1", [order_id])
    await _db.db.query("UPDATE event_registrations SET hold_expires_at = now() - interval '1 hour' WHERE id = $1", [first_reg["id"]])
    due = await expire_registration_holds(_db.db)
    assert due == 1
    states = await _db.db.query("SELECT id, status FROM event_registrations WHERE order_id = $1", [order_id])
    assert {row["status"] for row in states} == {"expired"}
    dues = await _db.db.query("SELECT registration_id, status FROM payments WHERE order_id = $1", [order_id])
    assert all(row["status"] != "pending" for row in dues)
    regs = await _db.db.query("SELECT id FROM event_registrations WHERE order_id = $1", [order_id])
    assert seen and all(row["id"] in seen for row in regs)
    _ = teacher
