from __future__ import annotations

import asyncio
from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.calendar_sync import flows
from tests.calendar_sync.test_cases_01_04 import booked_lesson, booked_private, upcoming_count

GOOGLE_TENNIS = "tennis-g1"


async def lesson_on(api: httpx.AsyncClient, teacher, day: int, hour: str, place: str, title: str, kind: str = "group") -> str:
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(
        teacher,
        audience="all",
        capacity=1 if kind == "private" else 8,
        kind=kind,
        title=title,
        startDate=world.in_days(day),
        startTime=hour,
        location_name=place,
    )
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    return str(session["id"])


async def move_to(api: httpx.AsyncClient, teacher, booking_id: str, day: int, hour: str, place: str | None = None) -> None:
    [booking] = await db.db.query("SELECT session_id FROM bookings WHERE id = $1", [booking_id])
    body: dict[str, object] = {"date": world.in_days(day), "startTime": hour}
    if place is not None:
        body["locationName"] = place
    moved = await api.post(
        f"/v1/coach/sessions/{booking['session_id']}/move",
        headers={**(await on_the_phone(teacher)), "Idempotency-Key": uuid4().hex},
        json=body,
    )
    assert moved.status_code == 200, moved.text[:300]


async def setup_pair(api: httpx.AsyncClient, double: str):
    teacher, person = await world.coach("Alex Rivera"), await world.player("Maya Chen")
    booking_id = await booked_lesson(api, teacher, person)
    headers = await on_the_phone(person)
    await flows.connect(api, headers, double, "google", GOOGLE_TENNIS)
    want = await upcoming_count(person["userId"])
    await flows.wait_events(double, "google", GOOGLE_TENNIS, want)
    return teacher, person, headers, booking_id, want


async def setup_private(api: httpx.AsyncClient, double: str):
    teacher, person = await world.coach("Alex Rivera"), await world.player("Maya Chen")
    booking_id = await booked_private(api, teacher, person)
    headers = await on_the_phone(person)
    await flows.connect(api, headers, double, "google", GOOGLE_TENNIS)
    want = await upcoming_count(person["userId"])
    await flows.wait_events(double, "google", GOOGLE_TENNIS, want)
    return teacher, person, headers, booking_id, want


async def test_05_move_changes_the_same_entry(api: httpx.AsyncClient, double: str) -> None:
    teacher, _person, _headers, booking_id, want = await setup_private(api, double)
    await move_to(api, teacher, booking_id, 6, "10:00")
    seen = await flows.wait_events(double, "google", GOOGLE_TENNIS, want)
    assert len({e["ref"] for e in seen}) == want
    assert any(world.in_days(6) in e["start"] for e in seen)


async def test_06_move_keeps_one_entry_with_new_place(api: httpx.AsyncClient, double: str) -> None:
    teacher, _person, _headers, booking_id, want = await setup_private(api, double)
    await move_to(api, teacher, booking_id, 7, "18:00", "Westside Courts")
    seen = await flows.wait_events(double, "google", GOOGLE_TENNIS, want)
    assert any("Westside" in e["place"] for e in seen)
    assert len({e["ref"] for e in seen}) == want


async def test_07_cancel_removes_only_its_entry(api: httpx.AsyncClient, double: str) -> None:
    _teacher, person, _headers, booking_id, want = await setup_pair(api, double)
    cancelled = await api.post(
        f"/v1/bookings/{booking_id}/cancel",
        headers={**(await on_the_phone(person)), "Idempotency-Key": uuid4().hex},
        json={},
    )
    assert cancelled.status_code == 200, cancelled.text[:300]
    seen = await flows.wait_events(double, "google", GOOGLE_TENNIS, want - 1)
    assert len({e["ref"] for e in seen}) == want - 1


async def test_08_new_booking_adds_one_entry_for_both_sides(api: httpx.AsyncClient, double: str) -> None:
    teacher, person = await world.coach("Alex Rivera"), await world.player("Maya Chen")
    await booked_lesson(api, teacher, person)
    coach_headers, player_headers = await on_the_phone(teacher), await on_the_phone(person)
    await flows.connect(api, coach_headers, double, "google", GOOGLE_TENNIS)
    await flows.connect(api, player_headers, double, "google", GOOGLE_TENNIS)
    before_coach = await upcoming_count(teacher["userId"])
    before_player = await upcoming_count(person["userId"])
    await flows.wait_events(double, "google", GOOGLE_TENNIS, before_coach + before_player)
    session_id = await lesson_on(api, teacher, 5, "17:00", "Court A", "Extra clinic")
    made = await api.post("/v1/bookings", headers={**player_headers, "Idempotency-Key": uuid4().hex}, json={"sessionId": session_id})
    assert made.status_code == 201, made.text[:300]
    await flows.wait_events(double, "google", GOOGLE_TENNIS, before_coach + before_player + 2)


async def test_09_repeated_and_concurrent_syncs_make_no_duplicates(api: httpx.AsyncClient, double: str) -> None:
    teacher, person = await world.coach("Alex Rivera"), await world.player("Maya Chen")
    await booked_lesson(api, teacher, person)
    headers = await on_the_phone(person)
    await flows.connect(api, headers, double, "google", GOOGLE_TENNIS)
    want = await upcoming_count(person["userId"])
    await flows.wait_events(double, "google", GOOGLE_TENNIS, want)
    again = await asyncio.gather(*[api.put("/v1/calendar/connections/google", headers=headers, json={"calendar": GOOGLE_TENNIS}) for _ in range(2)])
    assert {a.status_code for a in again} == {200}
    third = await api.put("/v1/calendar/connections/google", headers=headers, json={"calendar": GOOGLE_TENNIS})
    assert third.status_code == 200, third.text[:300]
    seen = await flows.wait_events(double, "google", GOOGLE_TENNIS, want)
    assert len({e["ref"] for e in seen}) == want


async def test_10_switch_moves_upcoming_and_back(api: httpx.AsyncClient, double: str) -> None:
    _teacher, _person, headers, _booking, want = await setup_pair(api, double)
    assert want > 0
    switched = await api.put("/v1/calendar/connections/google", headers=headers, json={"calendar": "primary"})
    assert switched.json()["state"] == "connected", switched.text[:300]
    await flows.wait_events(double, "google", "primary", want)
    await flows.wait_events(double, "google", GOOGLE_TENNIS, 0)
    back = await api.put("/v1/calendar/connections/google", headers=headers, json={"calendar": GOOGLE_TENNIS})
    assert back.json()["state"] == "connected", back.text[:300]
    seen = await flows.wait_events(double, "google", GOOGLE_TENNIS, want)
    await flows.wait_events(double, "google", "primary", 0)
    assert len({e["ref"] for e in seen}) == want
