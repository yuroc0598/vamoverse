import asyncio
import os
from datetime import date, timedelta

import httpx

from app.core import db
from app.domains.events.service import cohosts as cohosts_svc
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, signup


async def test_invite_host_runs_on_one_connection(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Alex Rivera"), "Alex Rivera")
    friend_token = await signup(api, fresh_phone(), "Casey Lee")
    friend_headers = await onboard_coach(api, friend_token, "Casey Lee")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE user_id = (SELECT id FROM users WHERE display_name = 'Alex Rivera')")
    [friend] = await db.db.query("SELECT id FROM users WHERE display_name = 'Casey Lee'")
    [coach] = await db.db.query("SELECT id FROM users WHERE display_name = 'Alex Rivera'")
    start = (date.today() + timedelta(days=2)).isoformat()
    end = (date.today() + timedelta(days=4)).isoformat()
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "title": "Winter Junior Camp",
            "audience": "all",
            "capacity": 20,
            "locationName": "Central Park Courts",
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": [],
            "options": [{"label": "Whole camp", "priceCents": 0}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    assert friend_headers
    pool = db.PooledDatabase(os.environ["DATABASE_URL"], 1)
    await pool.open()
    try:
        host = await asyncio.wait_for(cohosts_svc.invite_host(pool, {"userId": coach["id"]}, event_id, None, None, friend["id"]), timeout=25)
    finally:
        await pool.close()
    assert host["status"] == "invited"
    [row] = await db.db.query("SELECT status FROM event_hosts WHERE event_id = $1 AND user_id = $2", [event_id, friend["id"]])
    assert row["status"] == "invited"
