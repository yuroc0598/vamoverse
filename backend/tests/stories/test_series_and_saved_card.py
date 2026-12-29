import re
from datetime import date
from uuid import uuid4

import httpx

from app.core import db
from app.core.db import tx
from app.domains.settlement.service.settlement import settle_checkout
from tests import world
from tests.api.people import on_the_phone
from tests.stories import money, people
from tests.stories.conftest import keyed


def _weekday(n: int) -> int:
    return date.fromisoformat(world.in_days(n)).isoweekday() % 7


class _Recording:
    def __init__(self, inner: db.Db, log: list[str]) -> None:
        self._inner = inner
        self._log = log

    async def query(self, text: str, params: list | None = None) -> list:
        self._log.append(re.sub(r"\s+", " ", str(text)))
        return await self._inner.query(text, params or [])

    def __getattr__(self, name: str) -> object:
        return getattr(self._inner, name)


async def _join(api: httpx.AsyncClient, teacher: dict, maya: dict) -> None:
    [code] = await db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    joined = await api.post(
        "/v1/me/coaches",
        headers={**keyed(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex},
        json={"code": code["code"], "playerId": maya["playerId"]},
        timeout=120.0,
    )
    assert joined.status_code in (200, 201), joined.text[:300]


async def test_checkout_takes_coach_and_session_locks_before_payment_row(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await money.coach(api, card=True)
    made = await world.lesson(
        teacher, title="Clinic", capacity=6, methods=["card"], cardTiming="at_booking", priceCents=3000, startDate=world.in_days(2), startTime="18:00"
    )
    [sid] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [made["offering"]["id"]])
    maya, _ = await people.player("Maya Chen")
    booked = await people.book(api, maya, sid["id"])
    match = re.search(r"id=(pay_[0-9a-f]+)", booked["checkoutUrl"])
    assert match
    payment_id = match.group(1)
    sql: list[str] = []
    async with tx() as t:
        await settle_checkout(_Recording(t, sql), payment_id, f"pi_dev_{payment_id}", None)
    advisory = next((i for i, q in enumerate(sql) if "pg_advisory_xact_lock" in q), -1)
    session_row = next((i for i, q in enumerate(sql) if re.search(r"FROM sessions WHERE id = \$1 FOR UPDATE", q)), -1)
    payment_row = next((i for i, q in enumerate(sql) if re.search(r"FROM payments p WHERE p\.id = \$1 FOR UPDATE", q)), -1)
    assert advisory >= 0
    assert session_row > advisory
    assert payment_row > session_row
    roster = await api.get(f"/v1/coach/sessions/{sid['id']}/roster", headers=keyed(await on_the_phone(teacher)), timeout=120.0)
    assert roster.status_code == 200, roster.text[:300]
    assert roster.json()["items"][0]["status"] == "held"
    assert roster.json()["items"][0]["paymentStatus"] == "due"


async def test_weekday_kept_keeps_saved_card_and_charges_nothing(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await money.coach(api, card=True)
    thead = keyed(await on_the_phone(teacher))
    maya, _ = await people.player("Maya Chen")
    await _join(api, teacher, maya)
    tue = _weekday(2)
    created = await api.post(
        "/v1/coach/offerings",
        headers={**thead, "Idempotency-Key": uuid4().hex},
        json={
            "kind": "private",
            "title": "Private lesson",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["card"],
            "cardTiming": "at_booking",
            "startDate": world.in_days(2),
            "startTime": "17:00",
            "durationMinutes": 60,
            "repeatWeekdays": [tue],
            "holidays": "keep",
            "forPlayerId": maya["playerId"],
        },
        timeout=120.0,
    )
    assert created.status_code in (200, 201), created.text[:300]
    oid = created.json()["offering"]["id"]
    booking_id = created.json()["booking"]["id"]
    accepted = await api.post(
        f"/v1/bookings/{booking_id}/accept-invite",
        headers={**keyed(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex},
        json={"method": "card"},
        timeout=120.0,
    )
    assert accepted.status_code in (200, 201), accepted.text[:300]
    await people.pay_checkout(api, accepted.json()["checkoutUrl"])
    thu = _weekday(4)
    moved = await api.post(
        f"/v1/coach/offerings/{oid}/move",
        headers={**thead, "Idempotency-Key": uuid4().hex},
        json={"repeatWeekdays": [tue, thu], "startDate": world.in_days(2), "startTime": "17:30"},
        timeout=120.0,
    )
    assert moved.status_code == 200, moved.text[:300]
    pays = await database.query(
        "SELECT purpose AS purpose, status AS status, amount_cents AS amount, refund_requested_cents AS requested"
        " FROM payments WHERE booking_id = $1 AND status <> 'canceled'",
        [booking_id],
    )
    assert [(p["purpose"], p["status"], p["amount"], p["requested"]) for p in pays] == [("card_setup", "succeeded", 0, 0)]
    [booked] = await database.query("SELECT status, payment_status, card_timing FROM bookings WHERE id = $1", [booking_id])
    assert (booked["status"], booked["payment_status"], booked["card_timing"]) == ("confirmed", "due", "day_before")
    times = await database.query(
        "SELECT DISTINCT to_char(starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS time"
        " FROM sessions WHERE offering_id = $1 AND status = 'scheduled'",
        [oid],
    )
    assert times == [{"time": "17:30"}]


async def test_taken_slot_keeps_time_and_cancelled_slot_moves(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    maya, _ = await people.player("Maya Chen")
    await _join(api, teacher, maya)
    created = await api.post(
        "/v1/coach/offerings",
        headers={**thead, "Idempotency-Key": uuid4().hex},
        json={
            "kind": "private",
            "title": "Private lesson",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["cash"],
            "startDate": world.in_days(2),
            "startTime": "17:00",
            "durationMinutes": 30,
            "repeatWeekdays": [_weekday(2)],
            "holidays": "keep",
            "forPlayerId": maya["playerId"],
        },
        timeout=120.0,
    )
    assert created.status_code in (200, 201), created.text[:300]
    oid = created.json()["offering"]["id"]
    sessions = await database.query("SELECT id, starts_at AS starts_at FROM sessions WHERE offering_id = $1 ORDER BY starts_at", [oid])
    second = sessions[1]
    extra = sessions[2]
    await database.query(
        "UPDATE sessions SET starts_at = $2::timestamptz + interval '30 minutes', ends_at = $2::timestamptz + interval '60 minutes' WHERE id = $1",
        [extra["id"], second["starts_at"]],
    )
    await database.query(
        "INSERT INTO sessions (id, offering_id, provider_id, starts_at, ends_at, capacity, price_cents, status)"
        " SELECT 'ses_cancelled', offering_id, provider_id, starts_at + interval '30 minutes',"
        " ends_at + interval '30 minutes', capacity, price_cents, 'cancelled' FROM sessions WHERE id = $1",
        [sessions[0]["id"]],
    )
    result = await api.post(f"/v1/coach/offerings/{oid}/move", headers={**thead, "Idempotency-Key": uuid4().hex}, json={"startTime": "17:30"}, timeout=120.0)
    assert result.status_code == 200, result.text[:300]
    assert re.search(r"stays at 5:00\sPM because 5:30\sPM is already taken that day\.", result.json()["notice"])
    after = await database.query(
        "SELECT id, to_char(starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS time"
        " FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at",
        [oid],
    )
    assert next(r for r in after if r["id"] == sessions[0]["id"])["time"] == "17:30"
    assert next(r for r in after if r["id"] == second["id"])["time"] == "17:00"
