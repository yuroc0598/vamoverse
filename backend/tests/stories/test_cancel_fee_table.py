import httpx
import pytest

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone


async def _late_cash_booking(api: httpx.AsyncClient, fee_pct: int) -> tuple[str, dict]:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified', cancel_window_hours = 72 WHERE id = $1", [teacher["providerId"]])
    await _db.db.query("UPDATE providers SET late_cancel_fee_pct = $2 WHERE id = $1", [teacher["providerId"], fee_pct])
    parent = await world.player("Pat Parent")
    junior = await world.junior(parent, "Kid One", 2015)
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    group = await world.lesson(teacher, kind="private", capacity=1, priceCents=4000, methods=["cash"], audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    mine = await on_the_phone(parent)
    made = await api.post("/v1/bookings", headers=mine, json={"sessionId": session["id"], "playerIds": [junior["id"]], "method": "cash"})
    assert made.status_code == 201, made.text[:200]
    bid = made.json()["booking"]["id"]
    paid = await api.post(f"/v1/coach/bookings/{bid}/mark-paid", headers=await on_the_phone(teacher), json={"method": "cash"})
    assert paid.status_code == 200, paid.text[:200]
    return bid, parent


@pytest.mark.parametrize(("fee_pct", "back"), [(0, 4000), (50, 2000), (100, 0)])
async def test_late_cancel_fee_table(api: httpx.AsyncClient, fee_pct: int, back: int) -> None:
    bid, parent = await _late_cash_booking(api, fee_pct)
    cancelled = await api.post(f"/v1/bookings/{bid}/cancel", headers=await on_the_phone(parent), json={})
    assert cancelled.status_code == 200, cancelled.text[:200]
    assert cancelled.json()["booking"]["status"] == ("cancelled" if fee_pct == 0 else "late_cancelled")
    rows = await _db.db.query("SELECT amount_cents AS amount FROM refunds_due WHERE booking_id = $1", [bid])
    assert [row["amount"] for row in rows] == ([back] if back else [])
