from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


async def test_cancel_day_notice_names_no_number(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    coach = await on_the_phone(teacher)
    lesson = await world.lesson(teacher, kind="group", capacity=1, priceCents=0, startTime="18:00")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    pat = await on_the_phone(await world.player("Pat Parent"))
    sam = await on_the_phone(await world.player("Sam Rivera"))
    first = await api.post("/v1/bookings", headers={**pat, "Idempotency-Key": uuid4().hex}, json={"sessionId": session["id"], "method": "cash"})
    assert first.status_code == 201, first.text[:300]
    second = await api.post("/v1/bookings", headers={**sam, "Idempotency-Key": uuid4().hex}, json={"sessionId": session["id"], "method": "cash"})
    assert second.status_code == 201, second.text[:300]
    [states] = await db.db.query("SELECT string_agg(status, ',' ORDER BY created_at) AS s FROM bookings WHERE session_id = $1", [session["id"]])
    assert states["s"] == "confirmed,waitlisted", states
    day = world.in_days(2)
    preview = await api.get(f"/v1/coach/days/{day}/cancel-preview", headers=coach)
    assert preview.is_success, preview.text[:300]
    rained = await api.post(
        f"/v1/coach/days/{day}/cancel",
        headers={**coach, "Idempotency-Key": uuid4().hex},
        json={"reason": "Rain", "version": preview.json()["version"]},
    )
    assert rained.is_success, rained.text[:300]
    assert rained.json()["message"] == "Cancelled. Everyone is told."
