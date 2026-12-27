import asyncio

import httpx

from app.core import db
from tests.stories.test_corrected_no_show import _new, _setup


async def _att(api, coach, bid, outcome):
    r = await api.put(f"/v1/coach/bookings/{bid}/attendance", headers=coach, json={"outcome": outcome})
    assert r.status_code == 200, r.text[:300]


async def _row(bid):
    [r] = await db.db.query("SELECT payment_status AS pay, balance_due_cents AS bal, sent_cents AS sent FROM bookings WHERE id = $1", [bid])
    rows = await db.db.query("SELECT amount_cents AS a FROM outside_receipts WHERE booking_id = $1 ORDER BY created_at", [bid])
    return r["pay"], r["bal"], r["sent"], [x["a"] for x in rows]


async def _part(api):
    coach, mine, bid = await _setup(api)
    await _att(api, coach, bid, "no_show")
    s = await api.post(f"/v1/bookings/{bid}/mark-sent", headers=_new(mine), json={"method": "venmo"})
    assert s.is_success, s.text[:200]
    await _att(api, coach, bid, "attended")
    return coach, mine, bid


async def _paid(api, coach, bid, **body):
    return await api.post(f"/v1/coach/bookings/{bid}/mark-paid", headers=_new(coach), json=body)


async def test_two_old_screens_with_equal_halves(api: httpx.AsyncClient) -> None:
    coach, _, bid = await _part(api)
    a = await _paid(api, coach, bid, method="venmo", seenCents=3000)
    b = await _paid(api, coach, bid, method="venmo", seenCents=3000)
    assert (a.status_code, b.status_code) == (200, 409), (a.text[:200], b.text[:200])
    assert await _row(bid) == ("due", 1500, None, [1500])
    c = await _paid(api, coach, bid, method="cash", seenCents=1500)
    assert c.status_code == 200, c.text[:200]
    assert await _row(bid) == ("paid_external", None, None, [1500, 1500])


async def test_at_the_same_moment(api: httpx.AsyncClient) -> None:
    coach, _, bid = await _part(api)
    got = await asyncio.gather(*[_paid(api, coach, bid, method="venmo", seenCents=3000) for _ in range(4)])
    assert sorted(g.status_code for g in got) == [200, 409, 409, 409], [g.text[:120] for g in got]
    assert await _row(bid) == ("due", 1500, None, [1500])


async def test_another_way_is_refused_and_the_report_stands(api: httpx.AsyncClient) -> None:
    coach, _, bid = await _part(api)
    await db.db.query("UPDATE providers SET zelle_contact = 'coach@example.com'")
    await db.db.query("UPDATE offerings SET pay_methods = ARRAY['venmo','zelle','cash']")
    for body in (
        {"method": "zelle", "seenCents": 3000},
        {"method": "cash", "seenCents": 3000},
        {"method": "venmo"},
        {},
        {"method": "venmo", "seenCents": 1500},
    ):
        r = await _paid(api, coach, bid, **body)
        assert r.status_code == 409
        assert await _row(bid) == ("due", None, 1500, [])


async def test_there_and_back_and_there(api: httpx.AsyncClient) -> None:
    coach, mine, bid = await _setup(api)
    await _att(api, coach, bid, "no_show")
    await api.post(f"/v1/bookings/{bid}/mark-sent", headers=_new(mine), json={"method": "venmo"})
    assert (await _paid(api, coach, bid, method="venmo", seenCents=1500)).status_code == 200
    assert await _row(bid) == ("paid_external", None, None, [1500])
    await _att(api, coach, bid, "attended")
    assert await _row(bid) == ("due", 1500, None, [1500])
    await _att(api, coach, bid, "no_show")
    assert await _row(bid) == ("paid_external", None, None, [1500])
    await _att(api, coach, bid, "attended")
    assert (await _paid(api, coach, bid, method="cash", seenCents=1500)).status_code == 200
    assert await _row(bid) == ("paid_external", None, None, [1500, 1500])
    await _att(api, coach, bid, "no_show")
    assert [b["a"] for b in await db.db.query("SELECT amount_cents AS a FROM refunds_due WHERE booking_id = $1", [bid])] == [1500]
    await _att(api, coach, bid, "attended")
    assert await _row(bid) == ("paid_external", None, None, [1500, 1500])
    assert not await db.db.query("SELECT 1 FROM refunds_due WHERE booking_id = $1", [bid])


async def test_undo_after_the_part_and_after_the_rest(api: httpx.AsyncClient) -> None:
    coach, _, bid = await _part(api)
    before = await _row(bid)
    assert (await _paid(api, coach, bid, method="venmo", seenCents=3000)).status_code == 200
    u = await api.post(f"/v1/coach/bookings/{bid}/undo-mark-paid", headers=_new(coach), json={})
    assert u.is_success, u.text[:200]
    assert (await _row(bid))[:3] == before[:3]
    assert sum((await _row(bid))[3]) == 0
    assert (await _paid(api, coach, bid, method="venmo", seenCents=3000)).status_code == 200
    assert (await _paid(api, coach, bid, method="cash", seenCents=1500)).status_code == 200
    u = await api.post(f"/v1/coach/bookings/{bid}/undo-mark-paid", headers=_new(coach), json={})
    assert u.is_success, u.text[:200]
    assert (await _row(bid))[:3] == ("due", 1500, None)
    live = await db.db.query("SELECT COALESCE(sum(amount_cents), 0)::int AS n FROM outside_receipts WHERE booking_id = $1", [bid])
    assert live[0]["n"] == 1500


async def test_the_family_pays_the_rest(api: httpx.AsyncClient) -> None:
    coach, mine, bid = await _part(api)
    assert (await _paid(api, coach, bid, method="venmo", seenCents=3000)).status_code == 200
    d = (await api.get(f"/v1/bookings/{bid}", headers=mine)).json()
    assert d["balanceDueCents"] == 1500
    sent = await api.post(f"/v1/bookings/{bid}/mark-sent", headers=_new(mine), json={"method": "venmo"})
    assert sent.is_success, sent.text[:200]
    assert await _row(bid) == ("due", 1500, 1500, [1500])
    got = await _paid(api, coach, bid, method="venmo", seenCents=1500)
    assert got.is_success, got.text[:200]
    assert (await _row(bid))[0] == "paid_external"
    assert (await _row(bid))[3] == [1500, 1500]
