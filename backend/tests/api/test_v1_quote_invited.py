from __future__ import annotations

from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


async def test_order_quote_prices_invited_dates(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Quote Quinn")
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
    parent = await world.player("Quote Pam")
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    mine = await on_the_phone(parent)
    coach = await on_the_phone(teacher)
    feeder = await world.lesson(teacher, kind="group", capacity=40, startDate=world.in_days(9))
    [feeder_row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [feeder["offering"]["id"]])
    first = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": feeder_row["id"]})
    assert first.status_code == 201, first.text[:200]
    for r in rows:
        made = await api.post(f"/v1/coach/sessions/{r['id']}/players", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"playerId": me["id"]})
        assert made.status_code == 201, made.text[:200]
    quote = await api.post(
        "/v1/quotes",
        headers={**mine, "Idempotency-Key": uuid4().hex},
        json={"sessionId": rows[0]["id"], "playerIds": [me["id"]], "repeat": {"untilDate": world.in_days(9)}, "method": "venmo"},
    )
    assert quote.status_code == 200, quote.text[:300]
    body = quote.json()
    assert body["totalCents"] == 8000
    assert [d["status"] for d in body["players"][0]["dates"]] == ["booked", "booked"]
    assert body["players"][0]["lessons"] == 2
