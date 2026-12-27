from __future__ import annotations

import re
from datetime import datetime
from typing import TYPE_CHECKING, Any
from zoneinfo import ZoneInfo

from app.core import clock as clock_core
from app.core import text
from app.core.db import Db, maybe_one
from app.core.log import logger
from app.domains.bookings.repo.status import OPEN_STATUSES
from app.domains.chat.repo import group_events as repo
from app.domains.chat.service.payment_remind import usable_text
from app.domains.chat.service.threads import sync_member_rows
from app.domains.chat.service.updates import post_update, render_update
from app.shared.events_format import short_time
from app.shared.names import first_name
from app.shared.time import format_date_time, format_time, zoned_parts
from app.shared.wording import CANCEL_REASON_LABELS

if TYPE_CHECKING:
    from app.domains.chat.types import GroupEvent, GroupEventDay, GroupLine, GroupSession, PostUpdateInput

DAY_MS = 86400000

SHORT_WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]

LONG_WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]


def clock(at: datetime, time_zone: str) -> str:
    return re.sub(r"[\u202f\xa0]", " ", format_time(at, time_zone)).replace(":00 ", " ", 1)


def dated(at: datetime, time_zone: str) -> str:
    return format_date_time(at, time_zone, {"hour": None, "minute": None})


def _weekday_name(at: datetime, time_zone: str, style: str) -> str:
    local = at.astimezone(ZoneInfo(time_zone))
    names = LONG_WEEKDAYS if style == "long" else SHORT_WEEKDAYS
    return names[local.weekday()]


def day_label(at: datetime, time_zone: str, weekday: str, now: datetime | None = None) -> str:
    ref = now if now is not None else clock_core.business_now()
    ahead = clock_core.ms(at) - clock_core.ms(ref)
    if -DAY_MS <= ahead < 7 * DAY_MS:
        return _weekday_name(at, time_zone, weekday)
    return dated(at, time_zone)


def moved_wording(from_: datetime, to: datetime, time_zone: str, now: datetime | None = None) -> dict[str, str]:
    day = day_label(from_, time_zone, "short", now)
    if zoned_parts(from_, time_zone)["date"] != zoned_parts(to, time_zone)["date"]:
        return {"day": day, "from": clock(from_, time_zone), "to": f"{dated(to, time_zone)} at {clock(to, time_zone)}"}
    first = clock(from_, time_zone)
    second = clock(to, time_zone)
    return {"day": day, "from": first[:-3] if first[-2:] == second[-2:] else first, "to": second}


def _require_recipients(recipients: Any) -> None:
    if not isinstance(recipients, list) or any(not isinstance(entry, str) or not entry for entry in recipients):
        raise Exception("a Group system line needs an explicit recipient list")


async def _guarded(t: Db, update: PostUpdateInput, recipients: list[str]) -> GroupLine:
    if not recipients:
        return {"status": "skipped", "reason": "no_recipients"}
    await t.query("SAVEPOINT group_system_line")
    try:
        result = await post_update(t, update)
        await t.query("RELEASE SAVEPOINT group_system_line")
        return {"status": "skipped", "reason": "no_new_rows"} if result["skipped"] else {"status": "posted", "audiences": result["posted"]}
    except Exception as error:
        await t.query("ROLLBACK TO SAVEPOINT group_system_line")
        await t.query("RELEASE SAVEPOINT group_system_line")
        logger.error("group_system_line_failed", {"kind": update["kind"], "subject": update["subject"]["id"], "error": error})
        return {"status": "failed", "reason": "write_failed"}


async def _offering_thread_id(t: Db, offering_id: str) -> str | None:
    row = await maybe_one(t, repo.OFFERING_THREAD, [offering_id])
    return row["id"] if row else None


async def _thread_for_session(t: Db, offering_id: str, session_id: str) -> str | None:
    row = await maybe_one(t, repo.SESSION_THREAD, [session_id])
    if row:
        return row["id"]
    return await _offering_thread_id(t, offering_id)


async def _event_thread_id(t: Db, event_id: str) -> str | None:
    row = await maybe_one(t, repo.EVENT_THREAD, [event_id])
    return row["id"] if row else None


async def close_camp_chat(t: Db, event_id: str) -> None:
    thread_id = await _event_thread_id(t, event_id)
    if thread_id is not None:
        await sync_member_rows(t, thread_id, "event")


async def post_group_lesson_moved(t: Db, session: GroupSession, from_: datetime) -> GroupLine:
    if clock_core.ms(from_) == clock_core.ms(session["startsAt"]):
        return {"status": "skipped", "reason": "unchanged"}
    thread_id = await _thread_for_session(t, session["offeringId"], session["id"])
    if thread_id is None:
        return {"status": "skipped", "reason": "no_thread"}
    rows = await t.query(repo.SESSION_RECIPIENTS, [session["id"], list(OPEN_STATUSES)])
    recipients = [row["id"] for row in rows]
    moves = ((await maybe_one(t, repo.LESSON_MOVES, [session["id"]])) or {"n": 0})["n"]
    _require_recipients(recipients)
    wording = moved_wording(from_, session["startsAt"], session["timezone"])
    params = {
        "coach": usable_text(first_name(session["providerName"] or "")),
        "title": usable_text(session["title"]),
        "day": usable_text(wording["day"]),
        "from": usable_text(wording["from"]),
        "to": usable_text(wording["to"]),
    }
    if any(not value for value in params.values()):
        return {"status": "skipped", "reason": "unusable_facts"}
    return await _guarded(
        t,
        {
            "kind": "lesson_moved",
            "eventKey": f"lesson_moved:{session['id']}:m{moves + 1}",
            "actor": "coach",
            "target": {"conversationId": thread_id},
            "params": params,
            "subject": {"type": "session", "id": session["id"]},
            "recipients": recipients,
        },
        recipients,
    )


async def _lesson_detail(t: Db, session_id: str) -> str | None:
    row: Any = await maybe_one(t, repo.SESSION_CANCEL_REASON, [session_id])
    if not row:
        return None
    label = CANCEL_REASON_LABELS.get(row["key"] or "")
    if not label:
        return None
    note = text.trim(row["note"] or "")
    return f"{label} · {note}" if note else label


async def _day_detail(t: Db, day_id: str) -> str | None:
    row: Any = await maybe_one(t, repo.DAY_CANCEL_REASON, [day_id])
    if not row:
        return None
    return text.trim(row["reason"] or "") or None


async def post_group_lesson_cancelled(t: Db, session: GroupSession, recipients: list[str]) -> GroupLine:
    _require_recipients(recipients)
    thread_id = await _offering_thread_id(t, session["offeringId"])
    if thread_id is None:
        row = await maybe_one(t, repo.SESSION_THREAD, [session["id"]])
        thread_id = row["id"] if row else None
    if thread_id is None:
        return {"status": "skipped", "reason": "no_thread"}
    label = day_label(session["startsAt"], session["timezone"], "long")
    [same_date] = await t.query(repo.SESSION_COUNT_ON_DATE_SQL, [session["offeringId"], session["timezone"], session["startsAt"]])
    if same_date["n"] > 1:
        label += f" at {short_time(session['startsAt'], session['timezone'])}"
    params = {
        "coach": usable_text(first_name(session["providerName"] or "")),
        "title": usable_text(session["title"]),
        "day": usable_text(label),
    }
    if any(not value for value in params.values()):
        return {"status": "skipped", "reason": "unusable_facts"}
    detail = await _lesson_detail(t, session["id"])
    if detail:
        params["detail"] = detail
    return await _guarded(
        t,
        {
            "kind": "lesson_cancelled",
            "eventKey": f"lesson_cancelled:{session['id']}:c",
            "actor": "coach",
            "target": {"conversationId": thread_id},
            "params": params,
            "subject": {"type": "session", "id": session["id"]},
            "recipients": recipients,
        },
        recipients,
    )


async def post_group_court_changed(t: Db, session: GroupSession, court: str, place: str, offering_wide: bool = False) -> GroupLine:
    thread_id = await _offering_thread_id(t, session["offeringId"]) if offering_wide else await _thread_for_session(t, session["offeringId"], session["id"])
    if thread_id is None:
        return {"status": "skipped", "reason": "no_thread"}
    lock = f"court_changed:{session['offeringId']}" if offering_wide else f"court_changed:{session['id']}"
    await t.query(repo.COURT_LOCK, [lock])
    if offering_wide:
        rows = await t.query(repo.OFFERING_RECIPIENTS, [session["offeringId"], list(OPEN_STATUSES)])
    else:
        rows = await t.query(repo.SESSION_RECIPIENTS, [session["id"], list(OPEN_STATUSES)])
    recipients = [row["id"] for row in rows]
    _require_recipients(recipients)
    changes = ((await maybe_one(t, repo.COURT_CHANGES, [session["id"]])) or {"n": 0})["n"]
    where = court if court.strip().lower() == place.strip().lower() else f"{court} at {place}"
    day = "" if offering_wide else f"{day_label(session['startsAt'], session['timezone'], 'long')}’s "
    params = {
        "coach": usable_text(first_name(session["providerName"] or "")),
        "title": usable_text(session["title"]),
        "day": day,
        "where": usable_text(where),
    }
    if any(not value for value in (params["coach"], params["title"], params["where"])):
        return {"status": "skipped", "reason": "unusable_facts"}
    return await _guarded(
        t,
        {
            "kind": "court_changed",
            "eventKey": f"court_changed:{session['id']}:c{changes + 1}",
            "actor": "coach",
            "target": {"conversationId": thread_id},
            "params": params,
            "subject": {"type": "session", "id": session["id"]},
            "recipients": recipients,
        },
        recipients,
    )


async def post_group_camp_day_plan(t: Db, event: GroupEvent, day: GroupEventDay, text: str) -> GroupLine:
    if event["kind"] != "camp":
        return {"status": "skipped", "reason": "unsupported_kind"}
    thread_id = await _event_thread_id(t, event["id"])
    if thread_id is None:
        return {"status": "skipped", "reason": "no_thread"}
    rows = await t.query(repo.CAMP_RECIPIENTS_SQL, [event["id"], day["id"]])
    recipients = [row["id"] for row in rows]
    _require_recipients(recipients)
    params = {
        "coach": usable_text(first_name(event["creatorName"] or "")),
        "title": usable_text(event["title"]),
        "day": usable_text(day_label(day["startsAt"], event["timezone"], "long")),
        "text": usable_text(text),
    }
    if any(not value for value in params.values()):
        return {"status": "skipped", "reason": "unusable_facts"}
    key = f"camp_day_plan:{day['id']}:plan"
    rendered = render_update("camp_day_plan", "coach", params)
    existing = await t.query(repo.EXISTING_PLAN, [thread_id, key])
    if not existing:
        return await _guarded(
            t,
            {
                "kind": "camp_day_plan",
                "eventKey": key,
                "actor": "coach",
                "target": {"conversationId": thread_id},
                "params": params,
                "subject": {"type": "event_day", "id": day["id"]},
                "recipients": recipients,
            },
            recipients,
        )
    await t.query(repo.REWRITE_PLAN, [thread_id, key, rendered["coach"], rendered["others"], rendered["title"]])
    return {"status": "posted", "audiences": ["coach", "others"]}


async def post_group_camp_day_cancelled(t: Db, event: GroupEvent, day: GroupEventDay, recipients: list[str]) -> GroupLine:
    _require_recipients(recipients)
    if event["kind"] != "camp":
        return {"status": "skipped", "reason": "unsupported_kind"}
    thread_id = await _event_thread_id(t, event["id"])
    if thread_id is None:
        return {"status": "skipped", "reason": "no_thread"}
    label = day_label(day["startsAt"], event["timezone"], "long")
    [same_date] = await t.query(repo.DAY_COUNT_ON_DATE_SQL, [event["id"], event["timezone"], day["startsAt"]])
    if same_date["n"] > 1:
        label += f" at {short_time(day['startsAt'], event['timezone'])}"
    params = {
        "coach": usable_text(first_name(event["creatorName"] or "")),
        "title": usable_text(event["title"]),
        "day": usable_text(label),
    }
    if any(not value for value in params.values()):
        return {"status": "skipped", "reason": "unusable_facts"}
    detail = await _day_detail(t, day["id"])
    if detail:
        params["detail"] = detail
    return await _guarded(
        t,
        {
            "kind": "camp_day_cancelled",
            "eventKey": f"camp_day_cancelled:{day['id']}:c",
            "actor": "coach",
            "target": {"conversationId": thread_id},
            "params": params,
            "subject": {"type": "event_day", "id": day["id"]},
            "recipients": recipients,
        },
        recipients,
    )
