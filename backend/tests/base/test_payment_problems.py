import os
from urllib.parse import urlsplit

import httpx
import pytest_asyncio

from app.core import db, settings
from app.domains.accounts.service.accounts import ensure_actor
from app.domains.accounts.service.sessions import create_session as open_session
from app.domains.settlement.service.settlement import apply_account_status, run_payment_jobs
from app.main import app
from tests import world
from tests.coverage import recorded
from tests.stories import people as story_people
from tests.stories.conftest import Client as KeyedClient


def _fixture_env() -> dict[str, str]:
    host = urlsplit(os.environ["DATABASE_URL"]).hostname or "127.0.0.1"
    port = urlsplit(os.environ["DATABASE_URL"]).port or 5432
    return {
        "VAMO_FIXTURE_OTP_CODE": "452683",
        "VAMO_FIXTURE_OPT_IN": "self-play",
        "NODE_ENV": "test",
        "VAMO_FIXTURE_EGRESS": "allowlisted-policy",
        "VAMO_FIXTURE_DISPOSABLE_DB": f"{host}:{port}",
        "PUSH_MODE": "off",
        "LOG_SINK": "off",
    }


@pytest_asyncio.fixture
async def api(database: db.Db):
    transport = recorded(httpx.ASGITransport(app=app, raise_app_exceptions=False))
    async with KeyedClient(transport=transport, base_url="http://test") as client:
        yield client


async def _booker(api: httpx.AsyncClient, name: str, user_id: str, phone: str) -> tuple[dict, dict]:
    made = await ensure_actor(db.db, {"id": user_id, "email": f"{user_id}@example.com", "name": name})
    await db.db.query(
        "UPDATE users SET phone = $2, phone_verified_at = now(), adult_confirmed_at = now(), password_set_at = now() WHERE id = $1",
        [made["userId"], phone],
    )
    first = await open_session(db.db, made["userId"], "app")
    onboarded = await api.post(
        "/v1/me/onboarding",
        headers={"authorization": f"Bearer {first['token']}"},
        json={"displayName": name, "adult": True, "playsTennis": True, "level": {"tier": "intermediate"}},
    )
    assert onboarded.status_code in (200, 201), onboarded.text[:200]
    await db.db.query("UPDATE users SET onboarded_at = now() WHERE id = $1", [made["userId"]])
    session = await open_session(db.db, made["userId"], "app")
    return made, {"authorization": f"Bearer {session['token']}"}


async def _paid_coach(api: httpx.AsyncClient, price_cents: int = 4000, methods: list | None = None, **changes) -> tuple[dict, dict, str]:
    await story_people.card_coach(api)
    teacher = await story_people.teacher("Alex Rivera")
    lesson = await world.lesson(teacher, priceCents=price_cents, methods=methods or ["card"], **changes)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    coach_session = await open_session(db.db, teacher["userId"], "app")
    return teacher, {"authorization": f"Bearer {coach_session['token']}"}, session["id"]


async def _set_payouts(user_id: str, provider_id: str, enabled: bool) -> None:
    [row] = await db.db.query("SELECT stripe_account_id AS a FROM providers WHERE id = $1", [provider_id])
    await apply_account_status(db.db, row["a"], enabled, enabled)
    assert user_id


async def test_cancel_and_waitlist_move_offer_needs_acceptance(api: httpx.AsyncClient, database: db.Db) -> None:
    settings.override(_fixture_env())
    try:
        teacher, _coach_headers, session_id = await _paid_coach(api, capacity=1)
        _ann, ann_phone = await _booker(api, "Ann Rao", "usr_resann1", "+14155550171")
        _bea, bea_phone = await _booker(api, "Bea Rao", "usr_resbea1", "+14155550172")
    finally:
        settings.override(None)
    ann_booked = await api.post("/v1/bookings", headers=ann_phone, json={"sessionId": session_id, "method": "card"})
    assert ann_booked.status_code == 201, ann_booked.text[:300]
    await story_people.pay_checkout(api, ann_booked.json()["checkoutUrl"])
    bea_booked = await api.post("/v1/bookings", headers=bea_phone, json={"sessionId": session_id, "method": "card"})
    assert bea_booked.status_code == 201, bea_booked.text[:300]
    await _set_payouts(teacher["userId"], teacher["providerId"], False)
    cancelled = await api.post(f"/v1/bookings/{ann_booked.json()['booking']['id']}/cancel", headers=ann_phone, json={})
    assert cancelled.status_code in (200, 201), cancelled.text[:300]
    [bea] = await db.db.query("SELECT status, payment_status FROM bookings WHERE id = $1", [bea_booked.json()["booking"]["id"]])
    assert (bea["status"], bea["payment_status"]) == ("offered", "none")
    checkout = await api.post(f"/v1/bookings/{bea_booked.json()['booking']['id']}/checkout", headers=bea_phone, json={})
    assert checkout.status_code == 409, checkout.text[:200]
    assert checkout.json()["error"]["code"] == "conflict"


async def test_late_fee_owed_with_no_payout_notice(api: httpx.AsyncClient, database: db.Db) -> None:
    settings.override(_fixture_env())
    try:
        teacher, _coach_headers, session_id = await _paid_coach(api, 8000, kind="private", capacity=1, cardTiming="after_session")
        await db.db.query("UPDATE providers SET late_cancel_fee_pct = 50 WHERE id = $1", [teacher["providerId"]])
        await story_people.soon(session_id)
        _maya, maya_phone = await _booker(api, "Maya Chen", "usr_resmaya2", "+14155550173")
    finally:
        settings.override(None)
    booked = await api.post("/v1/bookings", headers=maya_phone, json={"sessionId": session_id, "method": "card"})
    assert booked.status_code == 201, booked.text[:300]
    if booked.json().get("checkoutUrl"):
        await story_people.pay_checkout(api, booked.json()["checkoutUrl"])
    await _set_payouts(teacher["userId"], teacher["providerId"], False)
    cancelled = await api.post(f"/v1/bookings/{booked.json()['booking']['id']}/cancel", headers=maya_phone, json={})
    assert cancelled.status_code in (200, 201), cancelled.text[:300]
    [row] = await db.db.query("SELECT status, payment_status FROM bookings WHERE id = $1", [booked.json()["booking"]["id"]])
    assert (row["status"], row["payment_status"]) == ("late_cancelled", "due")
    assert await db.db.query("SELECT 1 FROM payments WHERE booking_id = $1 AND purpose = 'late_cancel_fee'", [booked.json()["booking"]["id"]]) == []
    notes = await db.db.query("SELECT kind FROM notifications WHERE user_id = $1", [teacher["userId"]])
    assert "payouts.needed" not in [n["kind"] for n in notes]
    assert (await run_payment_jobs(db.db))["charges"] == 0
    await _set_payouts(teacher["userId"], teacher["providerId"], True)
    assert (await run_payment_jobs(db.db))["charges"] == 0
    [row] = await db.db.query("SELECT status, payment_status FROM bookings WHERE id = $1", [booked.json()["booking"]["id"]])
    assert (row["status"], row["payment_status"]) == ("late_cancelled", "due")


async def test_switching_to_venmo_cancels_the_waiting_card_charge(api: httpx.AsyncClient, database: db.Db) -> None:
    settings.override(_fixture_env())
    try:
        teacher, coach_headers, _sid = await _paid_coach(api, 8000, kind="private", capacity=1, cardTiming="after_session", methods=["card", "venmo"])
        await db.db.query("UPDATE providers SET venmo_handle = 'coach-venmo' WHERE id = $1", [teacher["providerId"]])
        [session_id] = await db.db.query("SELECT id FROM sessions WHERE provider_id = $1 ORDER BY starts_at DESC LIMIT 1", [teacher["providerId"]])
        _maya, maya_phone = await _booker(api, "Maya Chen", "usr_resmaya3", "+14155550174")
    finally:
        settings.override(None)
    session_id = session_id["id"]
    booked = await api.post("/v1/bookings", headers=maya_phone, json={"sessionId": session_id, "method": "card"})
    assert booked.status_code == 201, booked.text[:300]
    booking_id = booked.json()["booking"]["id"]
    if booked.json().get("checkoutUrl"):
        await story_people.pay_checkout(api, booked.json()["checkoutUrl"])
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session_id])
    await _set_payouts(teacher["userId"], teacher["providerId"], False)
    attended = await api.put(f"/v1/coach/bookings/{booking_id}/attendance", headers=coach_headers, json={"outcome": "attended"})
    assert attended.status_code in (200, 204), attended.text[:300]
    [pending] = await db.db.query("SELECT status FROM payments WHERE booking_id = $1 AND mode = 'off_session'", [booking_id])
    assert pending["status"] == "pending"
    changed = await api.put(f"/v1/bookings/{booking_id}/pay-method", headers=maya_phone, json={"method": "venmo"})
    assert changed.status_code in (200, 201), changed.text[:300]
    [cancelled] = await db.db.query("SELECT status FROM payments WHERE booking_id = $1 AND mode = 'off_session'", [booking_id])
    assert cancelled["status"] == "canceled"
    await _set_payouts(teacher["userId"], teacher["providerId"], True)
    assert (await run_payment_jobs(db.db))["charges"] == 0
    [row] = await db.db.query("SELECT status, payment_status FROM bookings WHERE id = $1", [booking_id])
    assert (row["status"], row["payment_status"]) == ("attended", "due")
