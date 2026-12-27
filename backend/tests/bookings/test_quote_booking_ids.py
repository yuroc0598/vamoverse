from __future__ import annotations

from uuid import uuid4

import httpx
import pytest_asyncio

from app.core import db
from app.domains.accounts.service.players import get_player
from app.domains.bookings.service.family import quote_ask
from app.domains.schedule.service.sessions import require_session
from app.main import app
from tests import world
from tests.api.people import HERE, on_the_phone
from tests.coverage import recorded


@pytest_asyncio.fixture
async def api(database: db.Db):
    transport = recorded(httpx.ASGITransport(app=app, raise_app_exceptions=False))
    async with httpx.AsyncClient(transport=transport, base_url=HERE) as client:
        yield client


async def test_quote_dates_carry_invite_booking_ids(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await world.coach("Quote Quinn")
    await db.db.query("UPDATE providers SET venmo_handle = 'coach' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(
        teacher, capacity=8, priceCents=4000, methods=["venmo"], startDate=world.in_days(2), repeat_weekdays=[world.weekday_in(2)], end_date=world.in_days(9)
    )
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [group["offering"]["id"]])
    assert len(rows) == 2
    parent = await world.player("Quote Pam")
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    mine = await on_the_phone(parent)
    coach = await on_the_phone(teacher)
    first = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": rows[0]["id"]})
    assert first.status_code == 201, first.text[:200]
    made = await api.post(f"/v1/coach/sessions/{rows[1]['id']}/players", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"playerId": me["id"]})
    assert made.status_code == 201, made.text[:200]
    [inv] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [rows[1]["id"], me["id"]])
    player = await get_player(db.db, me["id"])
    assert player is not None
    out = await quote_ask(db.db, await require_session(db.db, rows[0]["id"]), [player], None)
    assert out["players"][0]["dates"][0]["bookingId"] is None
    out = await quote_ask(db.db, await require_session(db.db, rows[0]["id"]), [player], [await require_session(db.db, r["id"]) for r in rows])
    assert [d["bookingId"] for d in out["players"][0]["dates"]] == [None, inv["id"]]
