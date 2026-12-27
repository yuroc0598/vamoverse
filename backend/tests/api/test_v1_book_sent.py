from __future__ import annotations

from typing import Any
from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone, refusal


async def _session(price_cents: int = 4000, methods: list[str] | None = None, **changes: Any) -> dict:

    teacher = await world.coach("Sent Stan")
    await db.db.query(
        "UPDATE providers SET venmo_handle = 'coach', zelle_contact = 'z@x.co', safety_status = 'verified' WHERE id = $1", [teacher["providerId"]]
    )
    group = await world.lesson(teacher, capacity=8, priceCents=price_cents, methods=methods or ["venmo", "zelle", "cash"], **changes)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    return session


async def test_book_sent_reports_together(api: httpx.AsyncClient) -> None:
    session = await _session()
    payer = await world.player("Sent Sue")
    mine = await on_the_phone(payer)
    made = await api.post(
        "/v1/bookings",
        headers={**mine, "Idempotency-Key": uuid4().hex},
        json={"sessionId": session["id"], "playerIds": [payer["playerId"]], "method": "venmo", "sent": True, "seenTotalCents": 4000},
    )
    assert made.status_code == 201, made.text[:300]
    assert made.json()["reported"] == {"totalCents": 4000, "method": "venmo"}
    [row] = await db.db.query("SELECT sent_at FROM bookings WHERE id = $1", [made.json()["booking"]["id"]])
    assert row["sent_at"] is not None


async def test_book_sent_two_kids_one_report(api: httpx.AsyncClient) -> None:
    session = await _session(audience="juniors")
    mom = await world.player("Sent Mom")
    mine_of = await on_the_phone(mom)
    kids = [await world.junior(mom, "Adam Smith", 2016), await world.junior(mom, "Bella Jones", 2018)]
    made = await api.post(
        "/v1/bookings",
        headers={**mine_of, "Idempotency-Key": uuid4().hex},
        json={"sessionId": session["id"], "playerIds": [k["id"] for k in kids], "method": "venmo", "sent": True, "seenTotalCents": 8000},
    )
    assert made.status_code == 201, made.text[:300]
    assert len(made.json()["bookings"]) == 2
    assert made.json()["reported"] == {"totalCents": 8000, "method": "venmo"}


async def test_book_sent_changed_price_stops(api: httpx.AsyncClient) -> None:
    session = await _session()
    payer = await world.player("Sent Sal")
    mine = await on_the_phone(payer)
    await db.db.query("UPDATE sessions SET price_cents = 5000 WHERE id = $1", [session["id"]])
    stopped = await api.post(
        "/v1/bookings",
        headers={**mine, "Idempotency-Key": uuid4().hex},
        json={"sessionId": session["id"], "playerIds": [payer["playerId"]], "method": "venmo", "sent": True, "seenTotalCents": 4000},
    )
    assert refusal(stopped) == (409, "conflict", "amount_changed")
    assert stopped.json()["error"]["details"]["amountCents"] == 5000
    left = await db.db.query("SELECT count(*) AS n FROM bookings WHERE session_id = $1 AND player_id = $2", [session["id"], payer["playerId"]])
    assert left[0]["n"] == 0


async def test_book_without_sent_reports_nothing(api: httpx.AsyncClient) -> None:
    session = await _session()
    payer = await world.player("Sent Sid")
    mine = await on_the_phone(payer)
    made = await api.post(
        "/v1/bookings",
        headers={**mine, "Idempotency-Key": uuid4().hex},
        json={"sessionId": session["id"], "playerIds": [payer["playerId"]], "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    assert made.json()["reported"] is None
    [row] = await db.db.query("SELECT sent_at FROM bookings WHERE id = $1", [made.json()["booking"]["id"]])
    assert row["sent_at"] is None


async def test_book_sent_cash_books_without_report(api: httpx.AsyncClient) -> None:
    session = await _session()
    payer = await world.player("Sent Cal")
    mine = await on_the_phone(payer)
    made = await api.post(
        "/v1/bookings",
        headers={**mine, "Idempotency-Key": uuid4().hex},
        json={"sessionId": session["id"], "playerIds": [payer["playerId"]], "method": "cash", "sent": True},
    )
    assert made.status_code == 201, made.text[:300]
    assert made.json()["reported"] is None


async def test_book_sent_same_tap_twice_books_once(api: httpx.AsyncClient) -> None:
    session = await _session()
    payer = await world.player("Sent Tam")
    mine = await on_the_phone(payer)
    body = {"sessionId": session["id"], "playerIds": [payer["playerId"]], "method": "venmo", "sent": True, "seenTotalCents": 4000}
    key = uuid4().hex
    first = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": key}, json=body)
    second = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": key}, json=body)
    assert (first.status_code, second.status_code) == (201, 201)
    assert second.json()["booking"]["id"] == first.json()["booking"]["id"]
    left = await db.db.query("SELECT count(*) AS n FROM bookings WHERE session_id = $1 AND player_id = $2", [session["id"], payer["playerId"]])
    assert left[0]["n"] == 1
    [one] = await db.db.query('SELECT sent_at AS "at", sent_cents AS "c" FROM bookings WHERE id = $1', [first.json()["booking"]["id"]])
    assert (one["at"] is not None, one["c"]) == (True, 4000)
    keys = await db.db.query(
        r"SELECT DISTINCT event_key FROM messages WHERE event_key LIKE 'payment\_sent:%' AND subject_id = $1", [first.json()["booking"]["id"]]
    )
    assert len(keys) == 1
    rows = await db.db.query("SELECT count(*) AS n FROM messages WHERE event_key = $1", [keys[0]["event_key"]])
    assert rows[0]["n"] == 2


async def test_book_sent_other_device_refuses_once(api: httpx.AsyncClient) -> None:
    session = await _session()
    payer = await world.player("Sent Sam")
    mine = await on_the_phone(payer)
    body = {"sessionId": session["id"], "playerIds": [payer["playerId"]], "method": "venmo", "sent": True, "seenTotalCents": 4000}
    first = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json=body)
    assert first.status_code == 201, first.text[:200]
    second = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json=body)
    assert second.status_code == 409, second.text[:200]
    left = await db.db.query("SELECT count(*) AS n FROM bookings WHERE session_id = $1 AND player_id = $2", [session["id"], payer["playerId"]])
    assert left[0]["n"] == 1
    [one] = await db.db.query('SELECT sent_at AS "at", sent_cents AS "c" FROM bookings WHERE id = $1', [first.json()["booking"]["id"]])
    assert (one["at"] is not None, one["c"]) == (True, 4000)
    keys = await db.db.query(
        r"SELECT DISTINCT event_key FROM messages WHERE event_key LIKE 'payment\_sent:%' AND subject_id = $1", [first.json()["booking"]["id"]]
    )
    assert len(keys) == 1
