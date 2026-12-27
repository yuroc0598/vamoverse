from __future__ import annotations

import asyncio
import urllib.parse
from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.calendar_sync import flows
from tests.calendar_sync.test_cases_01_04 import booked_lesson
from tests.calendar_sync.test_cases_05_10 import lesson_on

MARKERS = ("ya29.dd-", "EwD0-dd-", "1//dd-", "0.dd-")


async def test_no_token_in_any_answer_log_or_table(api: httpx.AsyncClient, double: str) -> None:
    teacher, person = await world.coach("Alex Rivera"), await world.player("Maya Chen")
    await booked_lesson(api, teacher, person)
    headers = await on_the_phone(person)
    seen: list[str] = []
    for provider, ref in (("google", "tennis-g1"), ("outlook", "cal-tennis")):
        authz = await api.post(f"/v1/calendar/connections/{provider}/authorization", headers=headers, json={"client": "web"})
        seen.append(authz.text)
        callback = await api.get(flows.path_of(flows.allow(double, authz.json()["authorizeUrl"])), headers=headers)
        seen.append(callback.headers.get("location", ""))
        grant = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(callback.headers["location"]).query)).get("grant", "")
        seen.append((await api.post(f"/v1/calendar/connections/{provider}/grant", headers=headers, json={"grant": grant})).text)
        seen.append((await api.get(f"/v1/calendar/connections/{provider}/calendars", headers=headers)).text)
        seen.append((await api.put(f"/v1/calendar/connections/{provider}", headers=headers, json={"calendar": ref})).text)
    seen.append((await api.get("/v1/calendar/connections", headers=headers)).text)
    session_id = await lesson_on(api, teacher, 5, "17:00", "Court A", "Extra clinic")
    seen.append((await api.post("/v1/bookings", headers={**headers, "Idempotency-Key": uuid4().hex}, json={"sessionId": session_id})).text)
    await flows.wait_events(double, "google", "tennis-g1", 2)
    await flows.wait_events(double, "outlook", "cal-tennis", 2)
    seen.append((await api.delete("/v1/calendar/connections/google", headers=headers)).text)
    seen.append((await api.delete("/v1/calendar/connections/outlook", headers=headers)).text)
    dumped = "\n".join(seen) + "\n" + (await flows.table_text(db.db))
    assert [marker for marker in MARKERS if marker in dumped] == []


async def test_short_lived_access_still_syncs_after_refresh(api: httpx.AsyncClient, double: str) -> None:
    teacher, person = await world.coach("Alex Rivera"), await world.player("Maya Chen")
    await booked_lesson(api, teacher, person)
    headers = await on_the_phone(person)
    flows.admin(double, "/admin/token-life", {"provider": "google", "seconds": 1})
    await flows.connect(api, headers, double, "google", "tennis-g1")
    await flows.wait_events(double, "google", "tennis-g1", 1)
    await asyncio.sleep(2)
    session_id = await lesson_on(api, teacher, 5, "17:00", "Court A", "Extra clinic")
    made = await api.post("/v1/bookings", headers={**headers, "Idempotency-Key": uuid4().hex}, json={"sessionId": session_id})
    assert made.status_code == 201, made.text[:300]
    seen = await flows.wait_events(double, "google", "tennis-g1", 2)
    assert len({e["ref"] for e in seen}) == 2
    assert [marker for marker in MARKERS if marker in (await flows.table_text(db.db))] == []
