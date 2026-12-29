import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import money
from tests.stories.conftest import keyed


async def _started_cash(api: httpx.AsyncClient) -> tuple[dict, str]:
    teacher = await money.coach()
    await _db.db.query("UPDATE providers SET no_show_fee_pct = 25 WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(teacher, kind="private", capacity=1, priceCents=10000, methods=["cash"], audience="all")
    session = (await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]]))[0]
    person = await world.player("Pat Parent")
    made = await world.booked(person, session["id"], method="cash")
    bid = made["booking"]["id"]
    marked = await api.post(f"/v1/coach/bookings/{bid}/mark-paid", headers=keyed(await on_the_phone(teacher)), json={})
    assert marked.status_code == 200, marked.text[:200]
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session["id"]])
    return teacher, bid


async def _kept(api: httpx.AsyncClient, teacher: dict) -> tuple[int, int, int]:
    summary = (await api.get("/v1/coach/money/summary", headers=keyed(await on_the_phone(teacher)))).json()
    return summary["collectedCents"], summary["refundedCents"], summary["collectedCents"] - summary["refundedCents"]


async def test_no_show_keeps_only_the_fee(api: httpx.AsyncClient) -> None:
    teacher, bid = await _started_cash(api)
    missed = await api.put(f"/v1/coach/bookings/{bid}/attendance", headers=keyed(await on_the_phone(teacher)), json={"outcome": "no_show", "waiveFee": False})
    assert missed.status_code == 200, missed.text[:200]
    [booking] = await _db.db.query("SELECT balance_due_cents AS owed FROM bookings WHERE id = $1", [bid])
    assert booking["owed"] == 2500
    sent = await api.post(f"/v1/coach/bookings/{bid}/refund-sent", headers=keyed(await on_the_phone(teacher)), json={})
    assert sent.status_code == 200, sent.text[:200]
    assert await _kept(api, teacher) == (10000, 7500, 2500)


async def test_no_show_waived_keeps_nothing(api: httpx.AsyncClient) -> None:
    teacher, bid = await _started_cash(api)
    missed = await api.put(f"/v1/coach/bookings/{bid}/attendance", headers=keyed(await on_the_phone(teacher)), json={"outcome": "no_show", "waiveFee": True})
    assert missed.status_code == 200, missed.text[:200]
    sent = await api.post(f"/v1/coach/bookings/{bid}/refund-sent", headers=keyed(await on_the_phone(teacher)), json={})
    assert sent.status_code == 200, sent.text[:200]
    assert await _kept(api, teacher) == (10000, 10000, 0)
