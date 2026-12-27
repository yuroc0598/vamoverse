from __future__ import annotations

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.api.test_v1_bookings_coach3 import _book_cash, _new, _player_id, _session_id


async def _titles(api: httpx.AsyncClient, person: dict[str, str]) -> list[tuple[str, str]]:
    seen = await api.get("/v1/calendar", headers=person, params={"from": world.in_days(0), "to": world.in_days(20)})
    assert seen.status_code == 200, seen.text[:300]
    return [(item["title"], (item["status"] or {}).get("key", "")) for item in seen.json()["items"]]


async def test_a_withdrawn_invite_leaves_both_calendars_a_cancelled_lesson_stays(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    booked = await world.lesson(
        teacher, kind="group", capacity=8, audience="all", title="Booked clinic", priceCents=500, methods=["cash"], startDate=world.in_days(3)
    )
    offered = await world.lesson(teacher, kind="group", capacity=8, audience="all", title="Invited clinic", startDate=world.in_days(4))
    maya = await world.player("Maya Chen")
    coach, player = await on_the_phone(teacher), await on_the_phone(maya)
    lesson = await _book_cash(api, player, await _session_id(booked["offering"]["id"]))
    target = await _session_id(offered["offering"]["id"])
    invited = await api.post(f"/v1/coach/sessions/{target}/invites", headers=_new(coach), json={"playerId": await _player_id(maya["userId"])})
    assert invited.status_code == 201, invited.text[:300]
    assert ("Invited clinic", "invited") in await _titles(api, player)
    for booking_id, person in ((invited.json()["bookingId"], coach), (lesson["id"], player)):
        gone = await api.post(f"/v1/bookings/{booking_id}/cancel", headers=_new(person), json={"reasonKey": "sick"})
        assert gone.status_code == 200, gone.text[:300]
    seen = await _titles(api, player)
    assert ("Booked clinic", "cancelled") in seen
    assert "Invited clinic" not in [title for title, _ in seen]
