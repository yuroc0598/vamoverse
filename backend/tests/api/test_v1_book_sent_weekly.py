from __future__ import annotations

from uuid import uuid4
from zoneinfo import ZoneInfo

import httpx

from app.core import db
from app.domains.payments.service.claims_list import read_claims
from app.domains.payments.service.to_pay import family_to_pay
from tests import world
from tests.api.people import on_the_phone, refusal


async def _weekly() -> tuple[dict, dict]:
    teacher = await world.coach("Weekly Wendy")
    await db.db.query("UPDATE providers SET venmo_handle = 'coach' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(
        teacher,
        capacity=8,
        priceCents=4000,
        methods=["venmo"],
        startDate=world.in_days(2),
        repeat_weekdays=sorted({world.weekday_in(2), world.weekday_in(9)}),
        end_date=world.in_days(9),
    )
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [group["offering"]["id"]])
    assert len(rows) == 2
    return teacher, rows[0]


async def test_weekly_sent_is_one_payment(api: httpx.AsyncClient) -> None:
    _, session = await _weekly()
    payer = await world.player("Weekly Will")
    mine = await on_the_phone(payer)
    made = await api.post(
        "/v1/bookings",
        headers={**mine, "Idempotency-Key": uuid4().hex},
        json={
            "sessionId": session["id"],
            "playerIds": [payer["playerId"]],
            "method": "venmo",
            "sent": True,
            "seenTotalCents": 8000,
            "repeat": {"untilDate": world.in_days(9)},
        },
    )
    assert made.status_code == 201, made.text[:300]
    assert made.json()["reported"] == {"totalCents": 8000, "method": "venmo"}
    ids = [b["id"] for b in made.json()["bookings"]]
    assert len(ids) == 2
    rows = await db.db.query("SELECT order_id, sent_at FROM bookings WHERE id = ANY($1)", [ids])
    assert rows[0]["order_id"] is not None and rows[0]["order_id"] == rows[1]["order_id"]
    assert rows[0]["sent_at"] == rows[1]["sent_at"]
    [teacher] = await db.db.query("SELECT provider_id FROM bookings WHERE id = $1", [ids[0]])
    claims = await read_claims(db.db, teacher["provider_id"])
    assert claims is not None and len(claims["rows"]) == 1
    assert claims["rows"][0]["amountCents"] == 8000
    topay = await family_to_pay(db.db, payer["userId"])
    assert topay is not None and len(topay["items"]) == 1
    assert (topay["items"][0]["waiting"], topay["items"][0]["reported"]) == (True, True)
    assert topay["items"][0]["amountText"] == "$80"
    lines = await db.db.query(r"SELECT DISTINCT event_key FROM messages WHERE event_key LIKE 'payment\_sent:%' AND subject_id = ANY($1)", [ids])
    assert len(lines) == 1
    bodies = await db.db.query("SELECT body FROM messages WHERE event_key = $1", [lines[0]["event_key"]])
    coach = next(b["body"] for b in bodies if "waiting for" not in b["body"])
    days = await db.db.query(
        "SELECT s.starts_at, o.timezone FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = s.offering_id"
        " WHERE b.id = ANY($1) ORDER BY s.starts_at",
        [ids],
    )
    assert "$80" in coach
    for day in days:
        zoned = day["starts_at"].astimezone(ZoneInfo(day["timezone"]))
        assert f"{zoned.strftime('%b')} {zoned.day}" in coach


async def test_weekly_sent_same_tap_twice_claims_once(api: httpx.AsyncClient) -> None:
    _, session = await _weekly()
    payer = await world.player("Weekly Wally")
    mine = await on_the_phone(payer)
    body = {
        "sessionId": session["id"],
        "playerIds": [payer["playerId"]],
        "method": "venmo",
        "sent": True,
        "seenTotalCents": 8000,
        "repeat": {"untilDate": world.in_days(9)},
    }
    key = uuid4().hex
    first = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": key}, json=body)
    second = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": key}, json=body)
    assert (first.status_code, second.status_code) == (201, 201)
    assert [b["id"] for b in second.json()["bookings"]] == [b["id"] for b in first.json()["bookings"]]
    ids = [b["id"] for b in first.json()["bookings"]]
    [teacher] = await db.db.query("SELECT provider_id FROM bookings WHERE id = $1", [ids[0]])
    claims = await read_claims(db.db, teacher["provider_id"])
    assert claims is not None and len(claims["rows"]) == 1
    keys = await db.db.query(r"SELECT DISTINCT event_key FROM messages WHERE event_key LIKE 'payment\_sent:%' AND subject_id = ANY($1)", [ids])
    assert len(keys) == 1


async def test_weekly_sent_changed_price_stops(api: httpx.AsyncClient) -> None:
    _, session = await _weekly()
    payer = await world.player("Weekly Wade")
    mine = await on_the_phone(payer)
    await db.db.query("UPDATE sessions SET price_cents = 5000 WHERE id = $1", [session["id"]])
    stopped = await api.post(
        "/v1/bookings",
        headers={**mine, "Idempotency-Key": uuid4().hex},
        json={
            "sessionId": session["id"],
            "playerIds": [payer["playerId"]],
            "method": "venmo",
            "sent": True,
            "seenTotalCents": 8000,
            "repeat": {"untilDate": world.in_days(9)},
        },
    )
    assert refusal(stopped) == (409, "conflict", "amount_changed")
    assert stopped.json()["error"]["details"]["amountCents"] == 9000
    left = await db.db.query(
        "SELECT count(*) AS n FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE s.id = $1 AND b.player_id = $2",
        [session["id"], payer["playerId"]],
    )
    assert left[0]["n"] == 0
