from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING

import pytest

from app.core import db, ids
from app.core.errors import AppError
from app.domains.accounts.service.accounts import ensure_actor, load_actor
from app.domains.chat.service import adult_group as groups
from app.domains.chat.service import group_events
from app.domains.chat.service.book_draft import parse_day_time
from app.domains.chat.service.reports import report_thread
from app.domains.chat.service.thread_dates import hide_thread_date
from app.domains.chat.service.thread_search import search_thread
from app.domains.chat.service.thread_settings import move_thread_pin, pin_thread
from tests import world

if TYPE_CHECKING:
    from app.domains.chat.types import GroupSession


def at(iso: str) -> datetime:
    return datetime.fromisoformat(iso)


async def _crew(database: db.Db) -> tuple:
    anna = await world.player("Anna Crew")
    bob = await world.player("Bob Crew")
    low, high = sorted([anna["userId"], bob["userId"]])
    await database.query("INSERT INTO connections (user_a, user_b, source) VALUES ($1, $2, 'booking')", [low, high])
    out = await groups.new_group(anna, {"requestId": "req-crew", "name": "Crew", "userIds": [bob["userId"]]})
    assert out["created"] is True
    return anna, bob, out["threadId"]


@pytest.mark.usefixtures("database")
async def test_charges_refuse_the_eleventh_request_in_an_hour() -> None:
    for _ in range(10):
        await groups._charge_adds("usr_rates", "cnv_rates", 5)
    with pytest.raises(AppError) as caught:
        await groups._charge_adds("usr_rates", "cnv_rates", 5)
    assert caught.value.code == "rate_limited"


@pytest.mark.usefixtures("database")
async def test_charges_refuse_too_many_ids_at_once() -> None:
    with pytest.raises(AppError) as caught:
        await groups._charge_adds("usr_bulk", "cnv_bulk", 101)
    assert caught.value.code == "rate_limited"


async def test_new_group_needs_a_finished_setup(database: db.Db) -> None:
    made = await ensure_actor(database, {"id": ids.new_id("usr"), "email": "fresh@example.com", "name": "Fresh"})
    actor = await load_actor(database, made["userId"])
    assert actor is not None
    with pytest.raises(AppError) as caught:
        await groups.new_group(actor, {"requestId": "req-fresh", "name": "Crew", "userIds": []})
    assert caught.value.code == "forbidden"
    assert caught.value.details == {"reason": "setup_required"}


async def test_moved_line_skips_an_unchanged_time(database: db.Db) -> None:
    session: GroupSession = {
        "id": "ses_same",
        "offeringId": "off_same",
        "title": "Clinic",
        "providerName": "Alex Rivera",
        "timezone": "America/Los_Angeles",
        "startsAt": at("2026-12-05T02:00:00Z"),
    }
    assert await group_events.post_group_lesson_moved(database, session, at("2026-12-05T02:00:00Z")) == {
        "status": "skipped",
        "reason": "unchanged",
    }


async def test_moved_line_skips_without_a_thread(database: db.Db) -> None:
    session: GroupSession = {
        "id": "ses_lost",
        "offeringId": "off_lost",
        "title": "Clinic",
        "providerName": "Alex Rivera",
        "timezone": "America/Los_Angeles",
        "startsAt": at("2026-12-05T02:00:00Z"),
    }
    assert await group_events.post_group_lesson_moved(database, session, at("2026-12-04T02:00:00Z")) == {
        "status": "skipped",
        "reason": "no_thread",
    }


async def test_camp_cancel_skips_a_non_camp(database: db.Db) -> None:
    event = {"id": "evt_soc", "kind": "tournament", "title": "Cup", "timezone": "America/Los_Angeles", "creatorName": "Alex"}
    day = {"id": "day_soc", "startsAt": at("2026-12-05T02:00:00Z")}
    assert await group_events.post_group_camp_day_cancelled(database, event, day, ["usr_soc"]) == {
        "status": "skipped",
        "reason": "unsupported_kind",
    }


async def test_search_thread_refuses_an_overlong_query(database: db.Db) -> None:
    actor = await world.player("Quinn Query")
    with pytest.raises(AppError) as caught:
        await search_thread(database, actor, "cnv_nowhere", "x" * 81)
    assert caught.value.code == "bad_request"


async def test_hide_thread_date_refuses_a_bad_date(database: db.Db) -> None:
    anna, _bob, thread = await _crew(database)
    with pytest.raises(AppError) as caught:
        await hide_thread_date(database, anna, thread, "tomorrow")
    assert caught.value.code == "bad_request"
    assert caught.value.details == {"reason": "date_invalid"}


async def test_move_pin_onto_itself_changes_nothing(database: db.Db) -> None:
    anna, _bob, thread = await _crew(database)
    assert await pin_thread(database, anna, thread) == {"pinned": True}
    assert await move_thread_pin(database, anna, thread, thread) == {"moved": False}


async def test_report_on_a_group_is_refused(database: db.Db) -> None:
    anna, _bob, thread = await _crew(database)
    with pytest.raises(AppError) as caught:
        await report_thread(database, anna, thread, None)
    assert caught.value.code == "bad_request"


def test_tonight_means_today() -> None:
    assert parse_day_time("tonight at 9", "2026-12-01") == {"date": "2026-12-01", "startTime": "21:00"}


def test_plain_hours_default_to_daytime() -> None:
    assert parse_day_time("sat 7", "2026-12-01") == {"date": "2026-12-05", "startTime": "07:00"}
    assert parse_day_time("sat 12", "2026-12-01") == {"date": "2026-12-05", "startTime": "12:00"}
    assert parse_day_time("sat 5", "2026-12-01") == {"date": "2026-12-05", "startTime": "17:00"}


async def test_cancelled_lesson_names_reason_in_detail(database: db.Db) -> None:
    from app.core.db import tx
    from app.core.paging import PageRequest
    from app.domains.chat.service.reading import list_messages
    from app.domains.chat.service.threads import offering_thread

    teacher = await world.coach("Alex Cancel")
    parent = await world.player("Maya Cancel")
    lesson = await world.lesson(teacher, title="Saturday Match Play", kind="group", audience="adults", capacity=8, startTime="18:00")
    [session] = await db.db.query("SELECT id, starts_at FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    [mine] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    await world.booked(parent, session["id"], playerIds=[mine["id"]], method="cash")
    thread_id = await offering_thread(database, teacher["providerId"], lesson["offering"]["id"])
    await db.db.query("UPDATE sessions SET cancel_reason_key = 'weather', cancel_note = 'Rain all morning' WHERE id = $1", [session["id"]])
    async with tx() as t:
        out = await group_events.post_group_lesson_cancelled(
            t,
            {
                "id": session["id"],
                "offeringId": lesson["offering"]["id"],
                "title": "Saturday Match Play",
                "providerName": "Alex Rivera",
                "timezone": "America/Los_Angeles",
                "startsAt": session["starts_at"],
            },
            [parent["userId"]],
        )
    assert out["status"] == "posted"
    seen = await list_messages(database, parent, thread_id, PageRequest(20, "", None))
    [line] = [m for m in seen["messages"] if m["update"] is not None]
    assert line["body"].startswith("Alex cancelled Saturday Match Play on ") and line["body"].endswith(".")
    assert line["update"]["detail"] == "Weather · Rain all morning"
    assert line["update"]["action"] == {"label": "View class", "path": f"/s/{session['id']}"}


async def test_cancelled_camp_day_names_reason_in_detail(database: db.Db) -> None:
    from app.core.db import tx
    from app.core.paging import PageRequest
    from app.domains.chat.service.reading import list_messages
    from app.domains.chat.service.threads import event_thread

    teacher = await world.coach("Alex Campday")
    parent = await world.player("Maya Campday")
    made = await world.camp(teacher, title="Winter Junior Camp")
    mine = await world.registered(parent, made)
    [day] = await db.db.query("SELECT id, starts_at FROM event_days WHERE event_id = $1 ORDER BY starts_at, id LIMIT 1", [made["event"]["id"]])
    thread_id = await event_thread(database, made["event"]["id"])
    await db.db.query("UPDATE event_days SET cancel_reason = 'Weather' WHERE id = $1", [day["id"]])
    async with tx() as t:
        out = await group_events.post_group_camp_day_cancelled(
            t,
            {"id": made["event"]["id"], "kind": "camp", "title": "Winter Junior Camp", "timezone": "America/Los_Angeles", "creatorName": "Alex Rivera"},
            {"id": day["id"], "startsAt": day["starts_at"]},
            [parent["userId"]],
        )
    assert out["status"] == "posted"
    seen = await list_messages(database, parent, thread_id, PageRequest(20, "", None))
    [line] = [m for m in seen["messages"] if m["update"] is not None]
    assert line["body"].startswith("Alex cancelled Winter Junior Camp on ") and "Refunds" not in line["body"]
    assert line["update"]["detail"] == "Weather"
    assert line["update"]["action"] == {"label": "View day", "path": f"/r/{mine['registration']['id']}?day={day['id']}"}
