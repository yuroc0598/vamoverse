from __future__ import annotations

from uuid import uuid4

import httpx

from app.core import clock, db
from app.shared import time as time_
from tests import world
from tests.api.people import on_the_phone


async def test_slot_mark_sent_twice_reports_once(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Slot Stan")
    await db.db.query("UPDATE providers SET venmo_handle = 'coach', private_minutes = 60, rate_private_cents = 8000 WHERE id = $1", [teacher["providerId"]])
    phone = await on_the_phone(teacher)
    saved = await api.post("/v1/coach/courts", headers={**phone, "Idempotency-Key": uuid4().hex}, json={"name": "Center"})
    assert saved.status_code == 201, saved.text[:200]
    day = world.in_days(3)
    read = (await api.get("/v1/coach/availability", headers=phone, params={"from": day, "to": day})).json()
    added = await api.post(
        "/v1/coach/availability",
        headers={**phone, "Idempotency-Key": uuid4().hex},
        json={
            "date": day,
            "startsAt": clock.iso(time_.zoned_to_utc(day, "09:00", read["timezone"])),
            "endsAt": clock.iso(time_.zoned_to_utc(day, "12:00", read["timezone"])),
            "recurrence": "once",
            "court": {"mode": "default"},
            "revision": read["revision"],
        },
    )
    assert added.status_code == 201, added.text[:200]
    slug = (await db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]]))[0]["slug"]
    payer = await world.player("Slot Sam")
    mine = await on_the_phone(payer)
    found = await api.get(f"/v1/coaches/{slug}/open-times", headers=mine)
    day_row = next(row for row in found.json()["days"] if row["date"] == day)
    made = await api.post(
        "/v1/open-times/book", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"slotToken": day_row["slots"][0]["slotToken"], "method": "venmo"}
    )
    assert made.status_code == 201, made.text[:300]
    booking_id = made.json()["booking"]["id"]
    first = await api.post(f"/v1/bookings/{booking_id}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    second = await api.post(f"/v1/bookings/{booking_id}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    assert (first.status_code, second.status_code) == (200, 200)
    [one] = await db.db.query('SELECT sent_at AS "at", sent_cents AS "c" FROM bookings WHERE id = $1', [booking_id])
    assert (one["at"] is not None, one["c"]) == (True, 8000)
    keys = await db.db.query(r"SELECT DISTINCT event_key FROM messages WHERE event_key LIKE 'payment\_sent:%' AND subject_id = $1", [booking_id])
    assert len(keys) == 1
    rows = await db.db.query("SELECT count(*) AS n FROM messages WHERE event_key = $1", [keys[0]["event_key"]])
    assert rows[0]["n"] == 2
