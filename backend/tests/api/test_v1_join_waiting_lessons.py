from __future__ import annotations

from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone

WHEN = {"startDate": world.in_days(5), "startTime": "16:00", "durationMinutes": 60}
NEXT_DAY = {**WHEN, "startDate": world.in_days(6)}


async def _coach() -> dict:
    teacher = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    [row] = await db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    return {"actor": teacher, "code": row["code"], "headers": await on_the_phone(teacher)}


async def _person(name: str) -> dict:
    actor = await world.player(name)
    [row] = await db.db.query("SELECT phone FROM users WHERE id = $1", [actor["userId"]])
    return {"actor": actor, "phone": row["phone"], "headers": await on_the_phone(actor)}


async def _send(api: httpx.AsyncClient, who: dict, path: str, body: dict) -> httpx.Response:
    return await api.post(path, headers={**who["headers"], "Idempotency-Key": uuid4().hex}, json=body)


async def _join(api: httpx.AsyncClient, who: dict, coach: dict) -> httpx.Response:
    return await _send(api, who, "/v1/me/coaches", {"code": coach["code"]})


async def _lesson(api: httpx.AsyncClient, coach: dict, title: str, when: dict, **more: object) -> httpx.Response:
    wish = {"kind": "private", "title": title, "audience": "all", "capacity": 1, "priceCents": 0, "visibility": "invite", "holidays": "keep", **when, **more}
    return await _send(api, coach, "/v1/coach/offerings", wish)


async def _for(person: dict) -> dict:
    return {"forPhone": person["phone"], "forName": person["actor"]["displayName"]}


async def _rows(person: dict) -> list[tuple[str, str]]:
    rows = await db.db.query(
        "SELECT o.title, b.status FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = s.offering_id"
        " WHERE b.booked_by_user_id = $1 ORDER BY s.starts_at, o.title",
        [person["actor"]["userId"]],
    )
    return [(r["title"], r["status"]) for r in rows]


async def _accepts(api: httpx.AsyncClient, person: dict, title: str) -> int:
    [row] = await db.db.query(
        "SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = s.offering_id"
        " WHERE b.booked_by_user_id = $1 AND o.title = $2",
        [person["actor"]["userId"], title],
    )
    return (await _send(api, person, f"/v1/bookings/{row['id']}/accept-invite", {})).status_code


async def _busy_coach(api: httpx.AsyncClient) -> dict:
    coach, taker = await _coach(), await _person("Tess Taken")
    assert (await _join(api, taker, coach)).status_code == 201
    assert (await _lesson(api, coach, "Taken", WHEN, **await _for(taker))).status_code == 201
    assert await _accepts(api, taker, "Taken") == 200
    return coach


async def test_a_lesson_the_coach_added_anyway_does_not_keep_the_invited_person_out(api: httpx.AsyncClient) -> None:
    coach, kit = await _busy_coach(api), await _person("Kit Invited")
    refused = await _lesson(api, coach, "On top", WHEN, **await _for(kit))
    assert (refused.status_code, refused.json()["error"]["details"]["reason"]) == (409, "clash")
    assert (await _lesson(api, coach, "On top", WHEN, allowOverlap=True, **await _for(kit))).status_code == 201
    assert (await _lesson(api, coach, "Free time", NEXT_DAY, **await _for(kit))).status_code == 201

    joined = await _join(api, kit, coach)
    assert (joined.status_code, joined.json().get("invitedLessons")) == (201, 2), joined.text[:300]
    assert await _rows(kit) == [("On top", "invited"), ("Free time", "invited")]
    assert [await _accepts(api, kit, title) for title in ("On top", "Free time")] == [200, 200]
    assert await _rows(kit) == [("On top", "confirmed"), ("Free time", "confirmed")]


async def test_the_yes_counts_only_for_the_lesson_it_was_given_for(api: httpx.AsyncClient) -> None:
    coach, kit, third = await _busy_coach(api), await _person("Kit Invited"), await _person("Theo Third")
    assert (await _lesson(api, coach, "On top", WHEN, allowOverlap=True, **await _for(kit))).status_code == 201
    assert (await _join(api, kit, coach)).status_code == 201
    for connected in (False, True):
        refused = await _lesson(api, coach, "A third", WHEN, **await _for(third))
        assert (refused.status_code, refused.json()["error"]["details"]["reason"]) == (409, "clash")
        if not connected:
            assert (await _join(api, third, coach)).status_code == 201
    assert await _rows(third) == []


async def test_add_anyway_reaches_somebody_who_is_connected_by_phone(api: httpx.AsyncClient) -> None:
    coach, kit = await _busy_coach(api), await _person("Kit Connected")
    assert (await _join(api, kit, coach)).status_code == 201
    made = await _lesson(api, coach, "On top", WHEN, allowOverlap=True, **await _for(kit))
    assert made.status_code == 201, made.text[:300]
    assert await _rows(kit) == [("On top", "invited")]


async def _session(api: httpx.AsyncClient, coach: dict, title: str, when: dict, **more: object) -> str:
    made = await _lesson(api, coach, title, when, **more)
    assert made.status_code == 201, made.text[:300]
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [made.json()["offering"]["id"]])
    return row["id"]


async def test_an_open_lesson_nobody_said_yes_to_is_left_out_and_the_person_still_joins(api: httpx.AsyncClient) -> None:
    coach, kit, other = await _coach(), await _person("Kit Invited"), await _person("Omar Other")
    assert (await _join(api, other, coach)).status_code == 201
    session_id = await _session(api, coach, "Open hour", WHEN)
    asked = await _send(api, coach, f"/v1/coach/sessions/{session_id}/phone-invites", {"phone": kit["phone"], "name": "Kit"})
    assert asked.status_code == 201, asked.text[:300]
    assert (await _lesson(api, coach, "Meanwhile", WHEN, allowOverlap=True, **await _for(other))).status_code == 201
    assert await _accepts(api, other, "Meanwhile") == 200

    joined = await _join(api, kit, coach)
    assert (joined.status_code, joined.json().get("invitedLessons")) == (201, 0), joined.text[:300]
    assert await _rows(kit) == []


async def test_a_class_that_filled_up_meanwhile_does_not_keep_the_invited_person_out(api: httpx.AsyncClient) -> None:
    coach, kit = await _coach(), await _person("Kit Invited")
    full = await _session(api, coach, "Full class", WHEN, kind="group", capacity=2, visibility="public")
    room = await _session(api, coach, "Class with room", NEXT_DAY, kind="group", capacity=2, visibility="public")
    for session_id in (full, room):
        asked = await _send(api, coach, f"/v1/coach/sessions/{session_id}/phone-invites", {"phone": kit["phone"], "name": "Kit"})
        assert asked.status_code == 201, asked.text[:300]
    for name in ("Una First", "Uwe Second"):
        await world.booked((await _person(name))["actor"], full)

    joined = await _join(api, kit, coach)
    assert (joined.status_code, joined.json().get("invitedLessons")) == (201, 1), joined.text[:300]
    assert await _rows(kit) == [("Class with room", "invited")]
    [seats] = await db.db.query("SELECT count(*)::int AS n FROM bookings WHERE session_id = $1", [full])
    assert seats["n"] == 2
