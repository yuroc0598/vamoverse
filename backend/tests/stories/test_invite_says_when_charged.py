from datetime import date, datetime, timedelta
from typing import Any
from uuid import uuid4

import httpx
import pytest

from app.core import clock, db
from app.domains.bookings.service.settling import charge_day_before
from app.domains.settlement.service.settlement import run_effects
from app.domains.students.service.joining import add_client
from tests import world
from tests.api.people import on_the_phone


async def _invited(api: httpx.AsyncClient, timing: str, weekly: bool, hours: int) -> tuple[dict[str, str], str, str, str]:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query(
        "UPDATE providers SET stripe_account_id = 'acct_test_invite_words', charges_enabled = true, safety_status = 'verified',"
        " cancel_window_hours = 24, late_cancel_fee_pct = 50 WHERE id = $1",
        [teacher["providerId"]],
    )
    maya = await world.player("Maya Chen")
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [maya["userId"]])
    await add_client(db.db, teacher["providerId"], me["id"], "booking")
    start = date.fromisoformat(world.in_days(4))
    repeat = {"repeatWeekdays": [(start.weekday() + 1) % 7]} if weekly else {}
    wish: dict[str, Any] = {"priceCents": 9000, "methods": ["card", "cash"], "cardTiming": timing, "startDate": start.isoformat(), "capacity": 8, **repeat}
    made = await world.lesson(teacher, **wish)
    [first] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at LIMIT 1", [made["offering"]["id"]])
    at = clock.business_now().replace(minute=0, second=0, microsecond=0) + timedelta(hours=hours)
    await db.db.query("UPDATE sessions SET starts_at = $2, ends_at = $2 + interval '1 hour' WHERE id = $1", [first["id"], at])
    coach = {**await on_the_phone(teacher), "Idempotency-Key": uuid4().hex}
    sent = await api.post(f"/v1/coach/sessions/{first['id']}/invites", headers=coach, json={"playerId": me["id"]})
    assert sent.status_code == 201, sent.text[:300]
    [booking] = await db.db.query("SELECT id FROM bookings WHERE player_id = $1", [me["id"]])
    return await on_the_phone(maya), first["id"], me["id"], booking["id"]


async def _taken_today(api: httpx.AsyncClient, booking_id: str) -> int:
    [payment] = await db.db.query("SELECT id FROM payments WHERE booking_id = $1", [booking_id])
    done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment["id"]})
    assert done.is_success, done.text[:300]
    await run_effects(db.db, await charge_day_before(db.db))
    [booking] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [booking_id])
    assert booking["status"] == "confirmed"
    [sums] = await db.db.query(
        "SELECT coalesce(sum(amount_cents), 0)::int AS cents FROM payments WHERE booking_id = $1 AND purpose = 'booking' AND status <> 'canceled'",
        [booking_id],
    )
    return sums["cents"]


@pytest.mark.parametrize(
    ("timing", "weekly", "hours", "says", "today"),
    [
        ("at_booking", True, 96, "when free cancelling ends", 0),
        ("at_booking", True, 5, "charged now", 9000),
        ("at_booking", False, 96, "charged now", 9000),
        ("after_session", True, 96, "charged after the lesson", 0),
        ("after_session", False, 96, "charged after the lesson", 0),
    ],
)
async def test_an_invite_says_when_the_card_is_charged(
    api: httpx.AsyncClient, database: db.Db, timing: str, weekly: bool, hours: int, says: str, today: int
) -> None:
    phone, session_id, player_id, booking_id = await _invited(api, timing, weekly, hours)
    quote = (await api.get(f"/v1/sessions/{session_id}/join-quote", headers=phone, params={"playerId": player_id})).json()
    sentence = quote["terms"]["sentences"]["card"].replace("Nothing is charged now.", "")
    assert [words for words in ("when free cancelling ends", "charged now", "charged after the lesson") if words in sentence] == [says]
    due = datetime.fromisoformat(quote["startsAt"]) - timedelta(hours=24)
    charge_at = quote["terms"]["chargeAt"]
    assert (charge_at and datetime.fromisoformat(charge_at)) == (due if says == "when free cancelling ends" else None)
    taken = await api.post(f"/v1/bookings/{booking_id}/accept-invite", headers={**phone, "Idempotency-Key": uuid4().hex}, json={"method": "card"})
    assert taken.status_code == 200, taken.text[:300]
    assert await _taken_today(api, booking_id) == today


async def test_somebody_without_an_invite_reads_the_class_setting(api: httpx.AsyncClient, database: db.Db) -> None:
    _, session_id, _, _ = await _invited(api, "at_booking", True, 96)
    lee = await world.player("Lee Park")
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [lee["userId"]])
    quote = (await api.get(f"/v1/sessions/{session_id}/join-quote", headers=await on_the_phone(lee), params={"playerId": me["id"]})).json()
    assert "Your card is charged now." in quote["terms"]["sentences"]["card"]
