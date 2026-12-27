from __future__ import annotations

import urllib.parse
from uuid import uuid4

import httpx
import pytest

from app.core import clock, db
from app.domains.calendar.service.feed import feed_items
from app.domains.calendar.service.list import calendar_list
from tests import world
from tests.api.people import on_the_phone
from tests.calendar_sync import flows

GOOGLE_TENNIS = "tennis-g1"
OUTLOOK_TENNIS = "cal-tennis"


async def upcoming_count(user_id: str) -> int:
    now = clock.now()
    items = await feed_items(db.db, user_id)
    return sum(1 for i in items if not i["cancelled"] and i["startsAt"] > now)


async def booked_lesson(api: httpx.AsyncClient, teacher, person, day: int = 2, title: str = "Clinic eight") -> str:
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(teacher, audience="all", capacity=8, title=title, startDate=world.in_days(day))
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    made = await api.post("/v1/bookings", headers={**(await on_the_phone(person)), "Idempotency-Key": uuid4().hex}, json={"sessionId": session["id"]})
    assert made.status_code == 201, made.text[:300]
    return str(made.json()["bookings"][0]["id"])


async def booked_private(api: httpx.AsyncClient, teacher, person, day: int = 2, title: str = "Solo hour") -> str:
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    solo = await world.lesson(teacher, kind="private", audience="all", capacity=1, title=title, startDate=world.in_days(day))
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [solo["offering"]["id"]])
    made = await api.post("/v1/bookings", headers={**(await on_the_phone(person)), "Idempotency-Key": uuid4().hex}, json={"sessionId": session["id"]})
    assert made.status_code == 201, made.text[:300]
    return str(made.json()["bookings"][0]["id"])


async def test_01_opening_the_page_connects_nothing(api: httpx.AsyncClient, double: str) -> None:
    person = await world.player()
    answered = await api.get("/v1/calendar/connections", headers=await on_the_phone(person))
    assert answered.status_code == 200, answered.text[:300]
    rows = {row["provider"]: row for row in answered.json()["providers"]}
    assert set(rows) == {"google", "outlook"}
    assert [rows[p]["state"] for p in ("google", "outlook")] == ["not_connected", "not_connected"]
    assert [rows[p]["available"] for p in ("google", "outlook")] == [True, True]
    assert flows.provider_hits(double, "google") == 0
    assert flows.provider_hits(double, "outlook") == 0


@pytest.mark.parametrize("provider", ["google", "outlook"])
async def test_02_allow_lists_only_writable_calendars(api: httpx.AsyncClient, double: str, provider: str) -> None:
    person = await world.player()
    headers = await on_the_phone(person)
    authz = await api.post(f"/v1/calendar/connections/{provider}/authorization", headers=headers, json={"client": "web"})
    assert authz.status_code == 200, authz.text[:300]
    assert authz.json()["authorizeUrl"].startswith(double), authz.text[:300]
    callback = await api.get(flows.path_of(flows.allow(double, authz.json()["authorizeUrl"])), headers=headers)
    assert callback.status_code == 303, callback.text[:300]
    grant = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(callback.headers["location"]).query)).get("grant", "")
    assert grant, callback.headers["location"]
    claimed = await api.post(f"/v1/calendar/connections/{provider}/grant", headers=headers, json={"grant": grant})
    assert claimed.json()["state"] == "choose_calendar", claimed.text[:300]
    calendars = await api.get(f"/v1/calendar/connections/{provider}/calendars", headers=headers)
    assert calendars.status_code == 200, calendars.text[:300]
    names = {c["name"] for c in calendars.json()["calendars"]}
    assert names == {"Personal", "Tennis"}, calendars.text[:300]
    assert {c["primary"] for c in calendars.json()["calendars"] if c["name"] == "Personal"} == {True}
    assert (await flows.row_of(api, headers, provider))["state"] == "choose_calendar"
    events = flows.page_events(double)
    assert all(len(items) == 0 for (place, _ref), items in events.items() if place == provider)


async def test_03_pick_tennis_syncs_upcoming_lessons(api: httpx.AsyncClient, double: str) -> None:
    teacher, person = await world.coach("Alex Rivera"), await world.player("Maya Chen")
    await booked_lesson(api, teacher, person)
    headers = await on_the_phone(person)
    await flows.connect(api, headers, double, "google", GOOGLE_TENNIS)
    want = await upcoming_count(person["userId"])
    assert want > 0
    seen = await flows.wait_events(double, "google", GOOGLE_TENNIS, want)
    assert len({e["ref"] for e in seen}) == want
    assert flows.page_events(double).get(("google", "primary"), []) == []
    listed = await calendar_list(db.db, person, from_=world.in_days(0), to=world.in_days(30))
    assert want == sum(1 for i in listed["items"] if not i.get("cancelled", False) and i["startsAt"] > clock.now())


async def test_04_outlook_connected_beside_google(api: httpx.AsyncClient, double: str) -> None:
    teacher, person = await world.coach("Alex Rivera"), await world.player("Maya Chen")
    await booked_lesson(api, teacher, person)
    headers = await on_the_phone(person)
    await flows.connect(api, headers, double, "google", GOOGLE_TENNIS)
    await flows.connect(api, headers, double, "outlook", OUTLOOK_TENNIS)
    assert (await flows.row_of(api, headers, "google"))["state"] == "connected"
    assert (await flows.row_of(api, headers, "outlook"))["state"] == "connected"
    want = await upcoming_count(person["userId"])
    assert want > 0
    await flows.wait_events(double, "google", GOOGLE_TENNIS, want)
    await flows.wait_events(double, "outlook", OUTLOOK_TENNIS, want)
