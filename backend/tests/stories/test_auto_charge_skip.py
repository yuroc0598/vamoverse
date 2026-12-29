import re

import httpx

from app.core import db as _db
from app.domains.settlement.service.settlement import process_charges
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def test_early_paid_weekly_lesson_skips_the_auto_charge(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    coach = await on_the_phone(teacher)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach), json={})
    assert connected.status_code == 200, connected.text[:200]
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    day = world.in_days(9)
    offered = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach),
        json={
            "kind": "group",
            "title": "Weekly Clinic",
            "audience": "all",
            "capacity": 8,
            "priceCents": 4000,
            "methods": ["card"],
            "startDate": day,
            "startTime": "18:00",
            "durationMinutes": 60,
            "repeatWeekdays": [world.api_weekday(day)],
            "endDate": world.in_days(30),
            "holidays": "keep",
        },
    )
    assert offered.status_code == 201, offered.text[:200]
    offering_id = offered.json()["offering"]["id"]
    sessions = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [offering_id])
    assert len(sessions) >= 2
    session = sessions[0]
    parent = await world.player("Pat Parent")
    junior = await world.junior(parent, "Kid One", 2015)
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    made = await api.post("/v1/bookings", headers=await on_the_phone(parent), json={"sessionId": session["id"], "playerIds": [junior["id"]], "method": "card"})
    assert made.status_code == 201, made.text[:200]
    bid = made.json()["booking"]["id"]
    link = await api.post(f"/v1/bookings/{bid}/checkout", headers=await on_the_phone(parent), json={})
    assert link.status_code == 200, link.text[:200]
    payment = re.search(r"id=(pay_[0-9a-f]+)", link.json()["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    settled = await process_charges(_db.db)
    assert settled == 0
    charges = await _db.db.query("SELECT count(*) AS n FROM payments WHERE booking_id = $1 AND mode = 'off_session'", [bid])
    assert charges[0]["n"] == 0
    cancelled = await api.post(f"/v1/bookings/{bid}/cancel", headers=await on_the_phone(parent), json={})
    assert cancelled.status_code == 200, cancelled.text[:200]
    assert cancelled.json()["booking"]["status"] == "cancelled"
    [row] = await _db.db.query(
        "SELECT (SELECT status FROM payments WHERE id = $1) AS payment,"
        " (SELECT coalesce(sum(amount_cents), 0) FROM payment_refunds WHERE payment_id = $1) AS back",
        [payment],
    )
    assert (row["payment"], row["back"]) == ("refunded", 4000)
