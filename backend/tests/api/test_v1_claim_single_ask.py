from __future__ import annotations

from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _coach() -> dict:
    teacher = await world.coach("Sandy Check")
    await db.db.query("UPDATE providers SET venmo_handle = 'sandy-check' WHERE id = $1", [teacher["providerId"]])
    return teacher


async def _reported(api: httpx.AsyncClient, teacher: dict, payer: dict, price: int = 6000) -> tuple[str, str]:
    lesson = await world.lesson(teacher, kind="group", priceCents=price, methods=["venmo"], startDate=world.in_days(2))
    [s] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    made = await world.booked(payer, s["id"], method="venmo")
    bid = made["booking"]["id"]
    sent = await api.post(f"/v1/bookings/{bid}/mark-sent", headers=_new(await on_the_phone(payer)), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    return bid, s["id"]


async def _todo_claims(api: httpx.AsyncClient, teacher: dict) -> list[str]:
    seen = await api.get("/v1/todo", headers=await on_the_phone(teacher))
    assert seen.status_code == 200, seen.text[:300]
    return [c["kind"] for c in seen.json()["cards"] if c["kind"] in ("claim", "claim_check")]


async def _money_claims(api: httpx.AsyncClient, teacher: dict) -> tuple[int, int]:
    seen = await api.get("/v1/coach/money/summary", headers=await on_the_phone(teacher))
    assert seen.status_code == 200, seen.text[:300]
    body = seen.json()
    rows = (body.get("claims") or {}).get("rows") or []
    checks = (body.get("claimChecks") or {}).get("rows") or []
    return len(rows), len(checks)


async def test_coach_cancel_asks_once_then_refunds_once(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    payer = await world.player("Maya Single")
    bid, sid = await _reported(api, teacher, payer)
    coach = await on_the_phone(teacher)
    prev = await api.get(f"/v1/coach/sessions/{sid}/cancel-preview", headers=coach)
    gone = await api.post(f"/v1/coach/sessions/{sid}/cancel", headers=_new(coach), json={"reasonKey": "sick", "version": prev.json().get("version")})
    assert gone.status_code == 200, gone.text[:300]
    assert await _todo_claims(api, teacher) == ["claim"]
    assert await _money_claims(api, teacher) == (1, 0)
    got = await api.post(f"/v1/coach/bookings/{bid}/mark-paid", headers=_new(coach), json={"method": "venmo"})
    assert got.status_code == 200, got.text[:300]
    refunds = await db.db.query("SELECT amount_cents FROM refunds_due WHERE booking_id = $1", [bid])
    assert [r["amount_cents"] for r in refunds] == [6000]
    assert await _todo_claims(api, teacher) == []
    assert await _money_claims(api, teacher) == (0, 0)


async def test_player_cancel_in_time_asks_once(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    payer = await world.player("Tim Intime")
    bid, _ = await _reported(api, teacher, payer)
    mine = await on_the_phone(payer)
    gone = await api.post(f"/v1/bookings/{bid}/cancel", headers=_new(mine), json={})
    assert gone.status_code == 200, gone.text[:300]
    assert await _todo_claims(api, teacher) == ["claim"]
    assert await _money_claims(api, teacher) == (1, 0)
    coach = await on_the_phone(teacher)
    got = await api.post(f"/v1/coach/bookings/{bid}/mark-paid", headers=_new(coach), json={"method": "venmo"})
    assert got.status_code == 200, got.text[:300]
    refunds = await db.db.query("SELECT amount_cents FROM refunds_due WHERE booking_id = $1", [bid])
    assert [r["amount_cents"] for r in refunds] == [6000]


async def test_player_late_cancel_refunds_half(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    await db.db.query("UPDATE providers SET late_cancel_fee_pct = 50 WHERE id = $1", [teacher["providerId"]])
    payer = await world.player("Lara Late")
    bid, sid = await _reported(api, teacher, payer)
    await db.db.query("UPDATE sessions SET starts_at = now() + interval '1 hour', ends_at = now() + interval '2 hours' WHERE id = $1", [sid])
    mine = await on_the_phone(payer)
    gone = await api.post(f"/v1/bookings/{bid}/cancel", headers=_new(mine), json={})
    assert gone.status_code == 200, gone.text[:300]
    assert await _todo_claims(api, teacher) == ["claim"]
    assert await _money_claims(api, teacher) == (1, 0)
    coach = await on_the_phone(teacher)
    got = await api.post(f"/v1/coach/bookings/{bid}/mark-paid", headers=_new(coach), json={"method": "venmo"})
    assert got.status_code == 200, got.text[:300]
    refunds = await db.db.query("SELECT amount_cents FROM refunds_due WHERE booking_id = $1", [bid])
    assert [r["amount_cents"] for r in refunds] == [3000]


async def test_camp_day_cancel_asks_once(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    payer = await world.player("Pam Camp")
    made = await world.camp(teacher, title="Winter Junior Camp", audience="all", methods=["venmo"], options=[{"label": "Whole camp", "priceCents": 9000}])
    reg = await world.registered(payer, made)
    rid = reg["registration"]["id"]
    mine = await on_the_phone(payer)
    sent = await api.post(f"/v1/registrations/{rid}/mark-sent", headers=_new(mine), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:300]
    [day] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY date LIMIT 1", [made["event"]["id"]])
    coach = await on_the_phone(teacher)
    prev = await api.get(f"/v1/host/events/{made['event']['id']}/days/{day['id']}/cancel-preview", headers=coach)
    gone = await api.post(
        f"/v1/host/events/{made['event']['id']}/days/{day['id']}/cancel",
        headers=_new(coach),
        json={"reason": "Sick", "version": prev.json().get("version")},
    )
    assert gone.status_code == 200, gone.text[:300]
    assert await _todo_claims(api, teacher) == ["claim"]
    assert await _money_claims(api, teacher) == (1, 0)
    got = await api.post(f"/v1/host/registrations/{rid}/mark-paid", headers=_new(coach), json={"method": "venmo"})
    assert got.status_code == 200, got.text[:300]
    refunds = await db.db.query("SELECT amount_cents FROM refunds_due WHERE registration_id = $1", [rid])
    assert len(refunds) == 1


async def test_old_claim_asks_once(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    payer = await world.player("Ollie Old")
    bid, sid = await _reported(api, teacher, payer)
    coach = await on_the_phone(teacher)
    prev = await api.get(f"/v1/coach/sessions/{sid}/cancel-preview", headers=coach)
    gone = await api.post(f"/v1/coach/sessions/{sid}/cancel", headers=_new(coach), json={"reasonKey": "sick", "version": prev.json().get("version")})
    assert gone.status_code == 200, gone.text[:300]
    await db.db.query("UPDATE claim_checks SET claimed_at = now() - interval '30 days' WHERE booking_id = $1", [bid])
    assert await _todo_claims(api, teacher) == ["claim"]
    assert await _money_claims(api, teacher) == (1, 0)


async def test_claim_without_row_keeps_check(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    payer = await world.player("Willa Without")
    bid, sid = await _reported(api, teacher, payer)
    coach = await on_the_phone(teacher)
    prev = await api.get(f"/v1/coach/sessions/{sid}/cancel-preview", headers=coach)
    gone = await api.post(f"/v1/coach/sessions/{sid}/cancel", headers=_new(coach), json={"reasonKey": "sick", "version": prev.json().get("version")})
    assert gone.status_code == 200, gone.text[:300]
    await db.db.query("UPDATE bookings SET status = 'withdrawn' WHERE id = $1", [bid])
    assert await _todo_claims(api, teacher) == ["claim_check"]
    assert await _money_claims(api, teacher) == (0, 1)
