import re

import httpx
import pytest

from app.core import db as _db
from app.domains.accounts.service.accounts import load_actor
from app.domains.payments.service import core as payments_core
from app.domains.payments.service.processor import get_processor as real_get_processor
from app.domains.settlement.service.settlement import apply_processor_event, process_charges
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import keyed


async def _teacher(api: httpx.AsyncClient) -> dict:

    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    coach = await on_the_phone(teacher)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach), json={})
    assert connected.status_code == 200, connected.text[:200]
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text)
    assert provider, "no provider id"
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider.group(1)})
    assert (await api.post("/v1/coach/payouts/refresh", headers=keyed(coach), json={})).status_code == 200
    return teacher


async def _pay_after(api: httpx.AsyncClient, teacher: dict, methods: tuple[str, ...] = ("card",)) -> str:
    group = await world.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=list(methods), audience="all", card_timing="after_session")
    session = {"id": await people.session_id(group["offering"]["id"])}
    person = await world.player("Pat Parent")
    made = await world.booked(person, session["id"], method="card")
    bid = made["booking"]["id"]
    link = await api.post(f"/v1/bookings/{bid}/checkout", headers=await on_the_phone(person), json={})
    assert link.status_code == 200, link.text[:200]
    payment = link.json()["checkoutUrl"].split("id=")[1]
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '30 minutes' WHERE id = $1", [session["id"]])
    marked = await api.put(f"/v1/coach/bookings/{bid}/attendance", headers=keyed(await on_the_phone(teacher)), json={"outcome": "attended", "waive_fee": False})
    assert marked.status_code == 200, marked.text[:200]
    return bid


async def _state(bid: str) -> tuple:
    [booking] = await _db.db.query("SELECT payment_status FROM bookings WHERE id = $1", [bid])
    payments = await _db.db.query("SELECT status, attempts FROM payments WHERE booking_id = $1 AND mode = 'off_session'", [bid])
    return booking["payment_status"], [(p["status"], p["attempts"]) for p in payments]


def _failing_processor(monkeypatch: pytest.MonkeyPatch, calls: dict) -> None:
    async def fake_processor() -> object:
        inner = await real_get_processor()

        class Processor:
            async def charge_off_session(self, req: dict) -> dict:
                calls["charge"].append(req["paymentId"])
                raise RuntimeError("timeout")

            def __getattr__(self, name: str) -> object:
                return getattr(inner, name)

        return Processor()

    monkeypatch.setattr(payments_core, "get_processor", fake_processor)


async def test_last_processor_error_fails_and_late_success_reconciles(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    calls: dict[str, list] = {"charge": []}
    _failing_processor(monkeypatch, calls)
    teacher = await _teacher(api)
    bid = await _pay_after(api, teacher)
    await process_charges(_db.db)
    assert await _state(bid) == ("due", [("pending", 2)])
    await process_charges(_db.db)
    assert await _state(bid) == ("failed", [("failed", 3)])
    person = await world.player("Pat Parent")
    [payer] = await _db.db.query("SELECT payer_user_id AS id FROM payments WHERE booking_id = $1 AND mode = 'off_session'", [bid])
    _ = person
    notes = await _db.db.query("SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'payment.failed'", [payer["id"]])
    assert notes[0]["n"] == 1
    assert await process_charges(_db.db) == 0
    [pay] = await _db.db.query("SELECT id FROM payments WHERE booking_id = $1 AND mode = 'off_session'", [bid])
    assert (
        await apply_processor_event(_db.db, "evt_late", {"type": "payment.succeeded", "paymentId": pay["id"], "paymentIntentId": "pi_late"}, "stripe")
        == "processed"
    )
    assert await _state(bid) == ("paid", [("succeeded", 3)])


async def test_a_card_that_pays_after_the_family_sent_venmo_tells_the_coach_to_look(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    _failing_processor(monkeypatch, {"charge": []})
    teacher = await _teacher(api)
    await _db.db.query("UPDATE providers SET venmo_handle = 'alex-tennis' WHERE id = $1", [teacher["providerId"]])
    bid = await _pay_after(api, teacher, ("card", "venmo"))
    for _ in range(3):
        await process_charges(_db.db)
    [pay] = await _db.db.query("SELECT id, payer_user_id AS payer FROM payments WHERE booking_id = $1 AND mode = 'off_session' AND status = 'failed'", [bid])
    family = await load_actor(_db.db, pay["payer"])
    assert family is not None
    sent = await api.post(f"/v1/bookings/{bid}/mark-sent", headers=keyed(await on_the_phone(family)), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    for event in ("evt_card", "evt_card_again"):
        await apply_processor_event(_db.db, event, {"type": "payment.succeeded", "paymentId": pay["id"], "paymentIntentId": "pi_card"}, "stripe")
    assert await _db.db.query("SELECT payment_status AS paid, sent_at AS sent FROM bookings WHERE id = $1", [bid]) == [{"paid": "paid", "sent": None}]
    told = await _db.db.query("SELECT user_id AS who, title, body FROM notifications WHERE kind = 'payment.claim_cleared'")
    body = "Pat Parent paid by card and also says they sent $90 by Venmo. If it arrived, send it back."
    assert told == [{"who": teacher["userId"], "title": "Check for a double payment from Pat Parent", "body": body}]


async def test_webhook_before_result_keeps_one_charge(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    calls: dict[str, list] = {"refund": []}

    async def fake_processor() -> object:
        inner = await real_get_processor()

        class Processor:
            async def charge_off_session(self, req: dict) -> dict:
                await apply_processor_event(
                    _db.db, "evt_first", {"type": "payment.succeeded", "paymentId": req["paymentId"], "paymentIntentId": "pi_race"}, "stripe"
                )
                return {"ok": True, "paymentIntentId": "pi_race"}

            async def refund(self, intent: str, total: int, payment_id: str) -> None:
                calls["refund"].append((intent, total, payment_id))

            def __getattr__(self, name: str) -> object:
                return getattr(inner, name)

        return Processor()

    monkeypatch.setattr(payments_core, "get_processor", fake_processor)
    teacher = await _teacher(api)
    bid = await _pay_after(api, teacher)
    await process_charges(_db.db)
    assert await _state(bid) == ("paid", [("succeeded", 1)])
    assert calls["refund"] == []


async def test_late_success_after_final_changes_nothing(api: httpx.AsyncClient) -> None:
    teacher = await _teacher(api)
    bid = await _pay_after(api, teacher)
    [pay] = await _db.db.query("SELECT id, payment_intent_id AS i FROM payments WHERE booking_id = $1 AND mode = 'off_session'", [bid])
    assert (
        await apply_processor_event(_db.db, "evt_refund", {"type": "payment.refunded", "paymentIntentId": pay["i"], "refundedCents": 9000}, "stripe")
        == "processed"
    )
    assert (
        await apply_processor_event(_db.db, "evt_late", {"type": "payment.succeeded", "paymentId": pay["id"], "paymentIntentId": pay["i"]}, "stripe")
        == "processed"
    )
    assert await _state(bid) == ("refunded", [("refunded", 1)])


async def test_late_success_for_cash_paid_refunds_and_keeps_cash(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    calls: dict[str, list] = {"charge": [], "refund": [], "reverse": []}
    _failing_processor(monkeypatch, calls)
    teacher = await _teacher(api)
    bid = await _pay_after(api, teacher)
    coach = await on_the_phone(teacher)
    marked = await api.post(f"/v1/coach/bookings/{bid}/mark-paid", headers=keyed(coach), json={})
    assert marked.status_code == 200, marked.text[:200]

    async def recording() -> object:
        inner = await real_get_processor()

        class Processor:
            async def refund(self, intent: str, total: int, payment_id: str) -> None:
                calls["refund"].append((intent, total, payment_id))

            async def reverse_transfer(self, intent: str, total: int, payment_id: str) -> None:
                calls["reverse"].append((intent, total, payment_id))

            def __getattr__(self, name: str) -> object:
                return getattr(inner, name)

        return Processor()

    monkeypatch.setattr(payments_core, "get_processor", recording)
    [pay] = await _db.db.query("SELECT id FROM payments WHERE booking_id = $1 AND mode = 'off_session'", [bid])
    assert (
        await apply_processor_event(_db.db, "evt_late", {"type": "payment.succeeded", "paymentId": pay["id"], "paymentIntentId": "pi_late"}, "stripe")
        == "processed"
    )
    [booking] = await _db.db.query("SELECT payment_status FROM bookings WHERE id = $1", [bid])
    assert booking["payment_status"] == "paid_external"
    assert [c[:2] for c in calls["refund"]] == [("pi_late", 9300)]
    assert [c[:2] for c in calls["reverse"]] == [("pi_late", 8820)]


async def test_booking_and_payment_never_disagree(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    calls: dict[str, list] = {"charge": []}
    _failing_processor(monkeypatch, calls)
    teacher = await _teacher(api)
    bid = await _pay_after(api, teacher)
    [pending] = await _db.db.query("SELECT status FROM payments WHERE booking_id = $1 AND mode = 'off_session'", [bid])
    assert pending["status"] == "pending"
    monkeypatch.undo()
    await _db.db.query(
        """CREATE FUNCTION fail_booking() RETURNS trigger AS $$
           BEGIN IF NEW.payment_status = 'paid' THEN RAISE EXCEPTION 'crash'; END IF; RETURN NEW; END
           $$ LANGUAGE plpgsql"""
    )
    await _db.db.query("CREATE TRIGGER fail_booking BEFORE UPDATE ON bookings FOR EACH ROW EXECUTE FUNCTION fail_booking()")
    try:
        await process_charges(_db.db)
        raise AssertionError("charge should have raised")
    except AssertionError:
        raise
    except Exception:
        pass
    [payment] = await _db.db.query("SELECT status FROM payments WHERE booking_id = $1 AND mode = 'off_session'", [bid])
    assert payment["status"] == "pending"
    await _db.db.query("DROP TRIGGER fail_booking ON bookings")
    await _db.db.query("DROP FUNCTION fail_booking()")
    await process_charges(_db.db)
    [booking] = await _db.db.query("SELECT payment_status FROM bookings WHERE id = $1", [bid])
    [payment] = await _db.db.query("SELECT status FROM payments WHERE booking_id = $1 AND mode = 'off_session'", [bid])
    assert (booking["payment_status"], payment["status"]) == ("paid", "succeeded")


async def test_refund_and_dispute_webhooks_update_bookings(api: httpx.AsyncClient) -> None:
    teacher = await _teacher(api)
    group = await world.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["card"], audience="all", startDate=world.in_days(9))
    sessions = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [group["offering"]["id"]])
    person = await world.player("Pat Parent")
    first = await api.post(
        "/v1/bookings",
        headers=await on_the_phone(person),
        json={
            "sessionId": sessions[0]["id"],
            "playerIds": [(await _db.db.query("SELECT id FROM players WHERE guardian_user_id IS NULL ORDER BY created_at DESC LIMIT 1"))[0]["id"]],
            "method": "card",
        },
    )
    assert first.status_code == 201, first.text[:200]
    bid = first.json()["booking"]["id"]
    link = await api.post(f"/v1/bookings/{bid}/checkout", headers=await on_the_phone(person), json={})
    assert link.status_code == 200, link.text[:200]
    payment = link.json()["checkoutUrl"].split("id=")[1]
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    [pay] = await _db.db.query("SELECT payment_intent_id AS i FROM payments WHERE booking_id = $1 AND mode = 'checkout'", [bid])
    assert (
        await apply_processor_event(_db.db, "evt_ref", {"type": "payment.refunded", "paymentIntentId": pay["i"], "refundedCents": 4000}, "stripe")
        == "processed"
    )
    [booking] = await _db.db.query("SELECT payment_status FROM bookings WHERE id = $1", [bid])
    assert booking["payment_status"] == "refunded"
    assert await apply_processor_event(_db.db, "evt_dis", {"type": "payment.disputed", "paymentIntentId": pay["i"]}, "stripe") == "processed"
    [disputed] = await _db.db.query("SELECT payment_status FROM bookings WHERE id = $1", [bid])
    assert disputed["payment_status"] == "disputed"
