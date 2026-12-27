from __future__ import annotations

import asyncio
from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.calendar_sync import flows
from tests.calendar_sync.test_cases_01_04 import booked_lesson
from tests.calendar_sync.test_cases_05_10 import lesson_on

GOOGLE_TENNIS = "tennis-g1"
OUTLOOK_TENNIS = "cal-tennis"


async def sweep_until(double: str, provider: str, ref: str, count: int) -> None:
    from app.domains.calendar_sync.service.sync import sweep

    for _ in range(60):
        await sweep(db.db)
        if len(flows.page_events(double).get((provider, ref), [])) == count:
            return
        await asyncio.sleep(1)
    raise AssertionError(f"sweep did not converge {provider}/{ref} to {count}")


async def test_outlook_lost_answer_converges_to_one(api: httpx.AsyncClient, double: str) -> None:
    teacher, person = await world.coach("Alex Rivera"), await world.player("Maya Chen")
    await booked_lesson(api, teacher, person)
    headers = await on_the_phone(person)
    await flows.connect(api, headers, double, "outlook", OUTLOOK_TENNIS)
    await flows.wait_events(double, "outlook", OUTLOOK_TENNIS, 1)
    flows.admin(double, "/admin/fail", {"provider": "outlook", "method": "POST", "prefix": "/outlook/v1.0/", "times": 1, "status": 500, "then": "create"})
    session_id = await lesson_on(api, teacher, 5, "17:00", "Court A", "Extra clinic")
    made = await api.post("/v1/bookings", headers={**headers, "Idempotency-Key": uuid4().hex}, json={"sessionId": session_id})
    assert made.status_code == 201, made.text[:300]
    seen = await flows.wait_events(double, "outlook", OUTLOOK_TENNIS, 2)
    assert len({e["note"] for e in seen}) == 2
    posts = [c for c in flows.calls(double) if c["method"] == "POST" and c["path"].endswith("/events")]
    assert len(posts) <= 4, len(posts)


async def test_switch_interrupted_by_outage_recovers_clean(api: httpx.AsyncClient, double: str) -> None:
    teacher, person = await world.coach("Alex Rivera"), await world.player("Maya Chen")
    await booked_lesson(api, teacher, person)
    session_id = await lesson_on(api, teacher, 5, "17:00", "Court A", "Extra clinic")
    headers = await on_the_phone(person)
    made = await api.post("/v1/bookings", headers={**headers, "Idempotency-Key": uuid4().hex}, json={"sessionId": session_id})
    assert made.status_code == 201, made.text[:300]
    await flows.connect(api, headers, double, "google", GOOGLE_TENNIS)
    await flows.wait_events(double, "google", GOOGLE_TENNIS, 2)
    flows.admin(double, "/admin/fail", {"provider": "google", "method": "DELETE", "prefix": "/google/", "times": 100, "status": 503})
    switched = await api.put("/v1/calendar/connections/google", headers=headers, json={"calendar": "primary"})
    assert switched.json()["state"] == "connected", switched.text[:300]
    await flows.wait_events(double, "google", "primary", 2)
    assert len(flows.page_events(double).get(("google", GOOGLE_TENNIS), [])) == 2
    flows.admin(double, "/admin/fail", method="DELETE")
    await sweep_until(double, "google", GOOGLE_TENNIS, 0)
    assert len(flows.page_events(double).get(("google", "primary"), [])) == 2


async def test_disconnect_interrupted_by_outage_recovers_clean(api: httpx.AsyncClient, double: str) -> None:
    teacher, person = await world.coach("Alex Rivera"), await world.player("Maya Chen")
    await booked_lesson(api, teacher, person)
    headers = await on_the_phone(person)
    await flows.connect(api, headers, double, "google", GOOGLE_TENNIS)
    await flows.wait_events(double, "google", GOOGLE_TENNIS, 1)
    flows.admin(double, "/admin/fail", {"provider": "google", "method": "DELETE", "prefix": "/google/", "times": 100, "status": 503})
    removed = await api.delete("/v1/calendar/connections/google", headers=headers)
    assert removed.json()["state"] == "not_connected", removed.text[:300]
    await asyncio.sleep(3)
    assert len(flows.page_events(double).get(("google", GOOGLE_TENNIS), [])) == 1
    flows.admin(double, "/admin/fail", method="DELETE")
    await sweep_until(double, "google", GOOGLE_TENNIS, 0)
