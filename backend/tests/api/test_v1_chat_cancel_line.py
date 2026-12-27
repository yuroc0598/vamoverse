from datetime import UTC, datetime, time, timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo

import httpx
import pytest

from app.core import clock, db
from app.core.db import tx
from app.domains.chat.service import group_events
from app.domains.chat.service.class_mode import ensure_series_chat, offering_chat_row
from app.domains.chat.service.message_details import unread_count
from app.domains.chat.service.threads import event_thread, session_thread
from tests import world
from tests.api.people import on_the_phone

TITLE = "3.5 Doubles Clinic"
PACIFIC = ZoneInfo("America/Los_Angeles")
WEEK = timedelta(days=7)


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


def _wednesday(hour: int) -> datetime:
    day = datetime.now(PACIFIC).date() + timedelta(days=8)
    while day.isoweekday() != 3:
        day += timedelta(days=1)
    return datetime.combine(day, time(hour), PACIFIC)


def _dated(at: datetime) -> str:
    return f"{at:%a, %b} {at.day}"


async def _put_on(session_id: str, at: datetime) -> None:
    starts = at.astimezone(UTC)
    await db.db.query("UPDATE sessions SET starts_at = $2, ends_at = $3 WHERE id = $1", [session_id, starts, starts + timedelta(hours=1)])


async def _cast(api: httpx.AsyncClient, start_time: str = "18:00") -> dict:
    teacher = await world.coach("Alex Cancel")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    maya = await world.player("Maya Cancel")
    out = await world.player("Out Cancel")
    lesson = await world.lesson(
        teacher, title=TITLE, kind="group", audience="adults", capacity=8, startTime=start_time, repeat_weekdays=[2, 4], end_date=world.in_days(30)
    )
    offering_id = lesson["offering"]["id"]
    sessions = await db.db.query("SELECT id, starts_at FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [offering_id])
    await db.db.query("UPDATE offerings SET chat_mode = 'dates', archive_after_weeks = NULL WHERE id = $1", [offering_id])
    await world.booked(maya, sessions[0]["id"], method="cash")
    await world.booked(out, sessions[1]["id"], method="cash")
    return {"teacher": teacher, "maya": maya, "out": out, "offering": offering_id, "first": sessions[0], "second": sessions[1]}


async def _threads(database: db.Db, part: dict, general: bool = True) -> dict:
    ids: dict[str, str | None] = {"general": None, "dated": None}
    if general:
        async with tx() as t:
            offering = await offering_chat_row(t, part["offering"])
            assert offering is not None
            ids["general"] = await ensure_series_chat(t, offering)
    ids["dated"] = await session_thread(
        database,
        {
            "id": part["first"]["id"],
            "offeringId": part["offering"],
            "providerId": part["teacher"]["providerId"],
            "title": TITLE,
            "audience": "adults",
            "startsAt": part["first"]["starts_at"],
            "timezone": "America/Los_Angeles",
        },
    )
    return ids


async def _messages(api: httpx.AsyncClient, phone: dict[str, str], thread_id: str) -> list[dict]:
    answer = await api.get(f"/v1/threads/{thread_id}/messages", headers=phone)
    assert answer.status_code == 200, answer.text[:300]
    return answer.json()["messages"]


async def _unread(api: httpx.AsyncClient, phone: dict[str, str], thread_id: str) -> int:
    listed = await api.get("/v1/threads", headers=phone)
    assert listed.status_code == 200, listed.text[:300]
    [row] = [t for t in listed.json()["items"] if t["id"] == thread_id]
    return row["unread"]


async def test_cancel_posts_in_general_chat(api: httpx.AsyncClient, database: db.Db) -> None:
    part, at = await _cast(api), _wednesday(18)
    await _put_on(part["first"]["id"], at)
    ids = await _threads(database, part)
    assert ids["general"] and ids["dated"]
    coach, maya, out = await on_the_phone(part["teacher"]), await on_the_phone(part["maya"]), await on_the_phone(part["out"])
    gone = await api.post(f"/v1/coach/sessions/{part['first']['id']}/cancel", headers=_new(coach), json={"reasonKey": "weather"})
    assert gone.status_code == 200, gone.text[:300]
    general = await _messages(api, maya, ids["general"])
    [line] = [m for m in general if "cancelled 3.5 Doubles Clinic on " in m["body"]]
    assert line["body"] == f"Alex cancelled 3.5 Doubles Clinic on {_dated(at)}."
    assert [m for m in await _messages(api, maya, ids["dated"]) if "cancelled 3.5 Doubles Clinic on " in m["body"]] == []
    listed = await api.get("/v1/threads", headers=out)
    [out_row] = [t for t in listed.json()["items"] if t["id"] == ids["general"]]
    assert "cancelled 3.5 Doubles Clinic on " not in (out_row["lastMessage"] or "")
    assert await _unread(api, maya, ids["general"]) == 1
    before = await unread_count(db.db, part["maya"]["userId"])
    marked = await api.put(f"/v1/threads/{ids['general']}/read-position", headers=maya, json={"throughMessageId": line["id"]})
    assert marked.status_code in (200, 204), marked.text[:200]
    assert await _unread(api, maya, ids["general"]) == 0
    assert await unread_count(db.db, part["maya"]["userId"]) == before - 1


@pytest.mark.parametrize("ahead", [WEEK, WEEK - timedelta(minutes=1)], ids=["a week ahead names the date", "less than a week ahead names the weekday"])
async def test_cancel_names_the_day_as_far_as_it_is_away(api: httpx.AsyncClient, database: db.Db, ahead: timedelta) -> None:
    part, at = await _cast(api), _wednesday(18)
    await _put_on(part["first"]["id"], at)
    ids = await _threads(database, part)
    assert ids["general"]
    coach, maya = await on_the_phone(part["teacher"]), await on_the_phone(part["maya"])
    clock.pin(at.astimezone(UTC) - ahead)
    gone = await api.post(f"/v1/coach/sessions/{part['first']['id']}/cancel", headers=_new(coach), json={"reasonKey": "weather"})
    clock.pin(None)
    assert gone.status_code == 200, gone.text[:300]
    [line] = [m for m in await _messages(api, maya, ids["general"]) if "cancelled 3.5 Doubles Clinic on " in m["body"]]
    day = _dated(at) if ahead >= WEEK else "Wednesday"
    assert line["body"] == f"Alex cancelled 3.5 Doubles Clinic on {day}."


async def test_cancel_zeroes_prior_unread(api: httpx.AsyncClient, database: db.Db) -> None:
    part = await _cast(api)
    ids = await _threads(database, part)
    assert ids["general"] and ids["dated"]
    coach, maya = await on_the_phone(part["teacher"]), await on_the_phone(part["maya"])
    for n in range(3):
        sent = await api.post(f"/v1/threads/{ids['dated']}/messages", headers=_new(coach), json={"body": f"Heads up {n}"})
        assert sent.status_code == 201, sent.text[:300]
    assert await _unread(api, maya, ids["general"]) == 3
    tab_before = await unread_count(db.db, part["maya"]["userId"])
    gone = await api.post(f"/v1/coach/sessions/{part['first']['id']}/cancel", headers=_new(coach), json={"reasonKey": "weather"})
    assert gone.status_code == 200, gone.text[:300]
    assert await _unread(api, maya, ids["general"]) == 1
    assert await unread_count(db.db, part["maya"]["userId"]) == tab_before - 1


async def test_cancel_without_general_stays_in_date_chat(api: httpx.AsyncClient, database: db.Db) -> None:
    part, at = await _cast(api), _wednesday(18)
    await _put_on(part["first"]["id"], at)
    ids = await _threads(database, part, general=False)
    assert ids["general"] is None and ids["dated"]
    await db.db.query(
        "DELETE FROM conversation_members WHERE conversation_id IN"
        " (SELECT id FROM conversations WHERE kind = 'offering' AND offering_id = $1 AND session_id IS NULL)",
        [part["offering"]],
    )
    await db.db.query("DELETE FROM conversations WHERE kind = 'offering' AND offering_id = $1 AND session_id IS NULL", [part["offering"]])
    coach, maya = await on_the_phone(part["teacher"]), await on_the_phone(part["maya"])
    gone = await api.post(f"/v1/coach/sessions/{part['first']['id']}/cancel", headers=_new(coach), json={"reasonKey": "weather"})
    assert gone.status_code == 200, gone.text[:300]
    dated = await _messages(api, maya, ids["dated"])
    [line] = [m for m in dated if "cancelled 3.5 Doubles Clinic on " in m["body"]]
    assert line["body"] == f"Alex cancelled 3.5 Doubles Clinic on {_dated(at)}."
    assert await _unread(api, maya, ids["dated"]) == 0
    marked = await api.put(f"/v1/threads/{ids['dated']}/read-position", headers=maya, json={"throughMessageId": line["id"]})
    assert marked.status_code in (200, 204), marked.text[:200]
    assert await _unread(api, maya, ids["dated"]) == 0


async def test_move_posts_in_date_chat_as_now(api: httpx.AsyncClient, database: db.Db) -> None:
    part = await _cast(api)
    ids = await _threads(database, part)
    assert ids["general"] and ids["dated"]
    maya = await on_the_phone(part["maya"])
    async with tx() as t:
        out = await group_events.post_group_lesson_moved(
            t,
            {
                "id": part["first"]["id"],
                "offeringId": part["offering"],
                "title": TITLE,
                "providerName": "Alex Cancel",
                "timezone": "America/Los_Angeles",
                "startsAt": part["first"]["starts_at"],
            },
            part["second"]["starts_at"],
        )
    assert out["status"] == "posted"
    assert [m for m in await _messages(api, maya, ids["dated"]) if "moved " in m["body"]] != []
    assert [m for m in await _messages(api, maya, ids["general"]) if "moved " in m["body"]] == []


async def test_camp_cancel_posts_in_event_thread_as_now(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await world.coach("Alex Campx")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Maya Campx")
    made = await world.camp(teacher, title="Winter Camp")
    await world.registered(parent, made)
    [day] = await db.db.query("SELECT id, starts_at FROM event_days WHERE event_id = $1 ORDER BY starts_at, id LIMIT 1", [made["event"]["id"]])
    thread_id = await event_thread(database, made["event"]["id"])
    async with tx() as t:
        out = await group_events.post_group_camp_day_cancelled(
            t,
            {"id": made["event"]["id"], "kind": "camp", "creatorName": "Alex Campx", "title": "Winter Camp", "timezone": "America/Los_Angeles"},
            {"id": day["id"], "startsAt": day["starts_at"]},
            [parent["userId"]],
        )
    assert out["status"] == "posted"
    mine = await _messages(api, await on_the_phone(parent), thread_id)
    assert [m for m in mine if "cancelled " in m["body"]] != []


async def test_cancel_two_sessions_one_day_names_time(api: httpx.AsyncClient, database: db.Db) -> None:
    part, at = await _cast(api, start_time="20:00"), _wednesday(20)
    await _put_on(part["first"]["id"], at)
    await _put_on(part["second"]["id"], _wednesday(18))
    ids = await _threads(database, part)
    assert ids["general"] and ids["dated"]
    coach, maya = await on_the_phone(part["teacher"]), await on_the_phone(part["maya"])
    gone = await api.post(f"/v1/coach/sessions/{part['first']['id']}/cancel", headers=_new(coach), json={"reasonKey": "weather"})
    assert gone.status_code == 200, gone.text[:300]
    general = await _messages(api, maya, ids["general"])
    [line] = [m for m in general if "cancelled 3.5 Doubles Clinic on " in m["body"]]
    assert line["body"] == f"Alex cancelled 3.5 Doubles Clinic on {_dated(at)} at 8 PM."
