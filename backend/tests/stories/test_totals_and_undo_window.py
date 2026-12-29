from datetime import datetime

import httpx

from app.core import db as _db
from app.domains.payments.service.holds import held_for
from app.domains.payments.service.session_totals import session_totals_and_owed
from tests import world as _world
from tests.api.people import on_the_phone as _phone
from tests.stories import money as _money
from tests.stories.conftest import keyed as _keyed


async def test_totals_empty_ids(api: httpx.AsyncClient, database: _db.Db) -> None:
    assert await session_totals_and_owed(_db.db, "pro_missing", []) == ({}, {})


async def test_hold_without_expiry_is_none(api: httpx.AsyncClient, database: _db.Db) -> None:
    assert await held_for(_db.db, "booking_id", "bkg_missing", None, "America/Los_Angeles", None) is None
    assert await held_for(_db.db, "booking_id", "bkg_missing", datetime(2020, 1, 1), "America/Los_Angeles", None) is None


async def _paid_cash(api: httpx.AsyncClient) -> tuple[dict, dict, str]:

    teacher = await _money.coach()
    group = await _world.lesson(teacher, title="Cash Lesson", kind="private", capacity=1, priceCents=10000, methods=["cash"], audience="all")
    session = (await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]]))[0]
    person = await _world.player("Pat Cash")
    [player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [person["userId"]])
    made = await api.post(
        "/v1/bookings", headers=_keyed(await _phone(person)), json={"sessionId": session["id"], "playerIds": [player["id"]], "method": "cash"}
    )
    assert made.status_code == 201, made.text[:300]
    bid = made.json()["booking"]["id"]
    marked = await api.post(f"/v1/coach/bookings/{bid}/mark-paid", headers=_keyed(await _phone(teacher)), json={})
    assert marked.status_code == 200, marked.text[:200]
    return teacher, person, bid


async def test_undo_window_and_expiry(api: httpx.AsyncClient, database: _db.Db) -> None:

    teacher, _person, bid = await _paid_cash(api)
    undone = await api.post(f"/v1/coach/bookings/{bid}/undo-mark-paid", headers=_keyed(await _phone(teacher)), json={})
    assert undone.status_code == 200, undone.text[:200]
    [state] = await _db.db.query("SELECT payment_status FROM bookings WHERE id = $1", [bid])
    assert state["payment_status"] != "paid_external"
    second = await api.post(f"/v1/coach/bookings/{bid}/undo-mark-paid", headers=_keyed(await _phone(teacher)), json={})
    assert second.status_code != 200
    marked = await api.post(f"/v1/coach/bookings/{bid}/mark-paid", headers=_keyed(await _phone(teacher)), json={})
    assert marked.status_code == 200, marked.text[:200]
    await _db.db.query("UPDATE bookings SET paid_external_at = now() - interval '11 minutes' WHERE id = $1", [bid])
    late = await api.post(f"/v1/coach/bookings/{bid}/undo-mark-paid", headers=_keyed(await _phone(teacher)), json={})
    assert late.status_code != 200
    assert late.json()["error"]["details"]["reason"] == "undo_expired"
