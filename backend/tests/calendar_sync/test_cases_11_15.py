from __future__ import annotations

import asyncio
import urllib.parse
from uuid import uuid4

import httpx

from tests import world
from tests.api.people import on_the_phone, refusal
from tests.calendar_sync import flows
from tests.calendar_sync.test_cases_05_10 import lesson_on, move_to, setup_pair, setup_private

GOOGLE_TENNIS = "tennis-g1"


async def test_11_taken_permission_needs_sign_in_then_recovers(api: httpx.AsyncClient, double: str) -> None:
    teacher, _person, headers, booking_id, want = await setup_private(api, double)
    flows.admin(double, "/admin/revoke", {"provider": "google"})
    await move_to(api, teacher, booking_id, 6, "10:00")
    for _ in range(120):
        await asyncio.sleep(0.5)
        if (await flows.row_of(api, headers, "google"))["state"] == "needs_permission":
            break
    assert (await flows.row_of(api, headers, "google"))["state"] == "needs_permission"
    hits = flows.provider_hits(double, "google")
    extra = await lesson_on(api, teacher, 8, "11:00", "Court C", "Spare clinic")
    made = await api.post("/v1/bookings", headers={**headers, "Idempotency-Key": uuid4().hex}, json={"sessionId": extra})
    assert made.status_code == 201, made.text[:300]
    await asyncio.sleep(3)
    assert flows.provider_hits(double, "google") == hits
    await flows.connect(api, headers, double, "google", GOOGLE_TENNIS)
    seen = await flows.wait_events(double, "google", GOOGLE_TENNIS, want + 1)
    assert len({e["ref"] for e in seen}) == want + 1
    assert any(world.in_days(6) in e["start"] for e in seen)


async def test_12_deleted_calendar_can_be_replaced(api: httpx.AsyncClient, double: str) -> None:
    teacher, _person, headers, booking_id, want = await setup_private(api, double)
    flows.admin(double, "/admin/remove-calendar", {"provider": "google", "id": GOOGLE_TENNIS})
    await move_to(api, teacher, booking_id, 6, "10:00")
    for _ in range(120):
        await asyncio.sleep(0.5)
        if (await flows.row_of(api, headers, "google"))["state"] == "calendar_gone":
            break
    assert (await flows.row_of(api, headers, "google"))["state"] == "calendar_gone"
    calendars = await api.get("/v1/calendar/connections/google/calendars", headers=headers)
    assert "Tennis" not in {c["name"] for c in calendars.json()["calendars"]}
    gone = await api.put("/v1/calendar/connections/google", headers=headers, json={"calendar": GOOGLE_TENNIS})
    assert refusal(gone) == (409, "conflict", "calendar_gone")
    await flows.connect(api, headers, double, "google", "primary")
    seen = await flows.wait_events(double, "google", "primary", want)
    assert len({e["ref"] for e in seen}) == want


async def test_13a_not_now_connects_nothing(api: httpx.AsyncClient, double: str) -> None:
    for provider in ("google", "outlook"):
        person = await world.player()
        headers = await on_the_phone(person)
        authz = await api.post(f"/v1/calendar/connections/{provider}/authorization", headers=headers, json={"client": "web"})
        assert authz.status_code == 200, authz.text[:300]
        callback = await api.get(flows.path_of(flows.deny(double, authz.json()["authorizeUrl"])), headers=headers)
        assert callback.status_code == 303, callback.text[:300]
        assert dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(callback.headers["location"]).query)).get("problem") == "denied"
        assert (await flows.row_of(api, headers, provider))["state"] == "not_connected"


async def test_13b_unticked_permission_is_refused(api: httpx.AsyncClient, double: str) -> None:
    person = await world.player()
    headers = await on_the_phone(person)
    authz = await api.post("/v1/calendar/connections/google/authorization", headers=headers, json={"client": "web"})
    asked = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(authz.json()["authorizeUrl"]).query))["scope"].split(" ")
    assert len(asked) == 2, asked
    callback = await api.get(flows.path_of(flows.allow(double, authz.json()["authorizeUrl"], keep={asked[0]})), headers=headers)
    assert callback.status_code == 303, callback.text[:300]
    assert dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(callback.headers["location"]).query)).get("problem") == "scope"
    assert (await flows.row_of(api, headers, "google"))["state"] == "not_connected"


async def test_13c_unreadable_calendar_list_is_an_error(api: httpx.AsyncClient, double: str) -> None:
    person = await world.player()
    headers = await on_the_phone(person)
    authz = await api.post("/v1/calendar/connections/google/authorization", headers=headers, json={"client": "web"})
    callback = await api.get(flows.path_of(flows.allow(double, authz.json()["authorizeUrl"])), headers=headers)
    grant = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(callback.headers["location"]).query)).get("grant", "")
    await api.post("/v1/calendar/connections/google/grant", headers=headers, json={"grant": grant})
    flows.admin(double, "/admin/fail", {"provider": "google", "method": "GET", "prefix": "/google/calendar/v3/", "times": 5, "status": 500})
    calendars = await api.get("/v1/calendar/connections/google/calendars", headers=headers)
    assert calendars.status_code >= 400, calendars.text[:300]
    assert (await flows.row_of(api, headers, "google"))["state"] == "choose_calendar"


async def test_14_outage_is_made_up_once(api: httpx.AsyncClient, double: str) -> None:
    teacher, _person, headers, booking_id, want = await setup_private(api, double)
    flows.admin(double, "/admin/fail", {"provider": "*", "method": "*", "prefix": "/", "times": 1000, "status": 503, "retry_after": 1})
    await move_to(api, teacher, booking_id, 6, "10:00")
    flows.admin(double, "/admin/fail", method="DELETE")
    extra = await lesson_on(api, teacher, 8, "11:00", "Court C", "Spare clinic")
    made = await api.post("/v1/bookings", headers={**headers, "Idempotency-Key": uuid4().hex}, json={"sessionId": extra})
    assert made.status_code == 201, made.text[:300]
    seen = await flows.wait_events(double, "google", GOOGLE_TENNIS, want + 1)
    assert len({e["ref"] for e in seen}) == want + 1
    assert any(world.in_days(6) in e["start"] for e in seen)


async def test_15_disconnect_removes_upcoming_and_reconnects(api: httpx.AsyncClient, double: str) -> None:
    _teacher, _person, headers, _booking, want = await setup_pair(api, double)
    assert want > 0
    removed = await api.delete("/v1/calendar/connections/google", headers=headers)
    assert removed.json()["state"] == "not_connected", removed.text[:300]
    await flows.wait_events(double, "google", GOOGLE_TENNIS, 0)
    reopened = await api.post("/v1/calendar/connections/google/authorization", headers=headers, json={"client": "web"})
    assert reopened.status_code == 200, reopened.text[:300]
    await flows.connect(api, headers, double, "google", GOOGLE_TENNIS)
    seen = await flows.wait_events(double, "google", GOOGLE_TENNIS, want)
    assert len({e["ref"] for e in seen}) == want
