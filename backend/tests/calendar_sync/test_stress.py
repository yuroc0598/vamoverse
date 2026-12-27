from __future__ import annotations

import asyncio
import urllib.parse
from uuid import uuid4

import httpx

from app.core import db
from app.domains.calendar.service.feed import calendar_feed, feed_items
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.calendar_sync import flows
from tests.calendar_sync.test_cases_01_04 import booked_lesson, upcoming_count

GOOGLE_TENNIS = "tennis-g1"


async def test_two_people_connect_at_once(api: httpx.AsyncClient, double: str) -> None:
    teacher = await world.coach("Alex Rivera")
    first, second = await world.player("Maya Chen"), await world.player("Ken Park")
    await booked_lesson(api, teacher, first)
    await booked_lesson(api, teacher, second, day=3, title="Clinic nine")
    heads = [await on_the_phone(first), await on_the_phone(second)]
    await asyncio.gather(*[flows.connect(api, headers, double, "google", GOOGLE_TENNIS) for headers in heads])
    assert (await flows.row_of(api, heads[0], "google"))["state"] == "connected"
    assert (await flows.row_of(api, heads[1], "google"))["state"] == "connected"
    want = (await upcoming_count(first["userId"])) + (await upcoming_count(second["userId"]))
    seen = await flows.wait_events(double, "google", GOOGLE_TENNIS, want)
    assert len({e["ref"] for e in seen}) == want


async def test_coach_with_a_full_week_syncs_once(api: httpx.AsyncClient, double: str) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    person = await world.player("Maya Chen")
    for day in range(2, 9):
        group = await world.lesson(teacher, audience="all", capacity=8, title=f"Day clinic {day}", startDate=world.in_days(day), startTime="18:00")
        [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
        made = await api.post("/v1/bookings", headers={**(await on_the_phone(person)), "Idempotency-Key": uuid4().hex}, json={"sessionId": session["id"]})
        assert made.status_code == 201, made.text[:300]
    headers = await on_the_phone(teacher)
    await flows.connect(api, headers, double, "google", GOOGLE_TENNIS)
    want = await upcoming_count(teacher["userId"])
    assert want >= 7, want
    seen = await flows.wait_events(double, "google", GOOGLE_TENNIS, want, within=120)
    assert len({e["ref"] for e in seen}) == want


async def test_same_grant_cannot_be_claimed_twice(api: httpx.AsyncClient, double: str) -> None:
    person, stranger = await world.player(), await world.player("Ken Park")
    headers = await on_the_phone(person)
    authz = await api.post("/v1/calendar/connections/google/authorization", headers=headers, json={"client": "web"})
    callback = await api.get(flows.path_of(flows.allow(double, authz.json()["authorizeUrl"])), headers=headers)
    grant = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(callback.headers["location"]).query)).get("grant", "")
    assert (await api.post("/v1/calendar/connections/google/grant", headers=headers, json={"grant": grant})).status_code == 200
    again = await api.post("/v1/calendar/connections/google/grant", headers=headers, json={"grant": grant})
    assert refusal(again) == (409, "conflict", "grant_expired")
    authz2 = await api.post("/v1/calendar/connections/google/authorization", headers=headers, json={"client": "web"})
    callback2 = await api.get(flows.path_of(flows.allow(double, authz2.json()["authorizeUrl"])), headers=headers)
    grant2 = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(callback2.headers["location"]).query)).get("grant", "")
    foreign = await api.post("/v1/calendar/connections/google/grant", headers=await on_the_phone(stranger), json={"grant": grant2})
    assert refusal(foreign) == (409, "conflict", "grant_other_account")


async def test_private_link_feed_still_works_while_connected(api: httpx.AsyncClient, double: str) -> None:
    teacher, person = await world.coach("Alex Rivera"), await world.player("Maya Chen")
    await booked_lesson(api, teacher, person)
    headers = await on_the_phone(person)
    await flows.connect(api, headers, double, "google", GOOGLE_TENNIS)
    items = await feed_items(db.db, person["userId"])
    assert len(items) > 0
    feed = await calendar_feed(db.db, person["userId"])
    assert feed["httpsUrl"].endswith(".ics")
