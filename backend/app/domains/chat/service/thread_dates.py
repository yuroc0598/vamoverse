from __future__ import annotations

import re
from datetime import datetime
from functools import cmp_to_key
from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.chat.repo import thread_dates as repo
from app.domains.chat.service.message_details import thread_previews
from app.domains.chat.service.threads import require_member
from app.domains.chat.types import Convo, HiddenDate, RestoredDate, ThreadDate, ThreadLocation

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor

CIVIL_DATE = re.compile(r"\A\d{4}-\d{2}-\d{2}\Z", re.ASCII)


async def next_occurrence_session(db: Db, offering_id: str, now: datetime) -> str | None:
    row: Any = await maybe_one(
        db,
        repo.NEXT_SESSION,
        [offering_id, now],
    )
    return row["id"] if row else None


async def next_event_day(db: Db, event_id: str, now: datetime) -> str | None:
    row: Any = await maybe_one(db, repo.NEXT_DAY, [event_id, now])
    return row["id"] if row else None


async def thread_dates(db: Db, actor: Actor, conversation_id: str, now: datetime | None = None) -> list[ThreadDate]:
    convo = await require_member(db, actor, conversation_id)
    return await dates_for_thread(db, actor["userId"], convo, now if now is not None else clock.business_now())


async def dates_for_thread(db: Db, user_id: str, convo: Convo, now: datetime) -> list[ThreadDate]:
    conversation_id = convo["id"]
    removed = {r["date"] for r in await db.query(repo.REMOVED_DATES, [conversation_id, user_id])}
    out: list[ThreadDate] = []
    if convo["offeringId"]:
        rows = await db.query(
            repo.OFFERING_DATES,
            [convo["offeringId"], now],
        )
        date_ids = list(dict.fromkeys(r["threadId"] for r in rows if r["threadId"] is not None))
        member_of = (
            {
                r["id"]
                for r in await db.query(
                    repo.DATE_MEMBERS,
                    [date_ids, user_id],
                )
            }
            if date_ids
            else set()
        )
        previews = await thread_previews(db, user_id, [r["threadId"] if r["threadId"] in member_of else None for r in rows])
        for r in rows:
            if r["date"] in removed:
                continue
            link = r["threadId"] if r["threadId"] in member_of else None
            out.append(
                ThreadDate(
                    date=r["date"],
                    startsAt=clock.iso(r["startsAt"]),
                    endsAt=clock.iso(r["endsAt"]),
                    timezone=r["timezone"],
                    preview=previews.get(link) if link else None,
                    sessionId=r["sessionId"],
                    dayId=None,
                    threadId=link,
                )
            )
    elif convo["eventId"]:
        rows = await db.query(
            repo.EVENT_DATES,
            [convo["eventId"], now],
        )
        previews = await thread_previews(db, user_id, [conversation_id])
        for r in rows:
            if r["date"] not in removed:
                out.append(
                    ThreadDate(
                        date=r["date"],
                        startsAt=clock.iso(r["startsAt"]),
                        endsAt=clock.iso(r["endsAt"]),
                        timezone=r["timezone"],
                        preview=previews.get(conversation_id),
                        sessionId=None,
                        dayId=r["dayId"],
                        threadId=conversation_id,
                    )
                )
    return out


def _parse_iso(value: str) -> datetime:
    return datetime.fromisoformat(value)


def _place(
    out: dict[str, ThreadLocation],
    item_id: str,
    title: str | None,
    starts_at: datetime,
    ends_at: datetime,
    timezone: str,
    lat: float | None,
    lng: float | None,
) -> None:
    if not title or lat is None or lng is None or item_id in out:
        return
    out[item_id] = ThreadLocation(
        id=item_id,
        title=title,
        startsAt=clock.iso(starts_at),
        endsAt=clock.iso(ends_at),
        timezone=timezone,
        lat=lat,
        lng=lng,
    )


async def _direct_places(db: Db, actor: Actor, convo: Convo, now: datetime, out: dict[str, ThreadLocation]) -> None:
    if convo["kind"] == "direct" and convo["providerId"]:
        family = convo["directUserId"]
        if family is None:
            row: Any = await maybe_one(
                db,
                repo.DIRECT_FALLBACK_MEMBER,
                [convo["id"], actor["userId"], convo["providerUserId"] or ""],
            )
            family = row["id"] if row else None
        if family:
            sess = await db.query(
                repo.DIRECT_SESSIONS_SQL,
                [convo["providerId"], now, family],
            )
            for r in sess:
                _place(
                    out,
                    r["id"],
                    r["title"],
                    r["startsAt"],
                    r["endsAt"],
                    r["timezone"],
                    r["scLat"] if r["courtId"] else r["cLat"],
                    r["scLng"] if r["courtId"] else r["cLng"],
                )
            days = await db.query(
                repo.EVENT_DAY_ROWS,
                [convo["providerId"], now, family],
            )
            for r in days:
                _place(out, r["id"], r["title"], r["startsAt"], r["endsAt"], r["timezone"], r["lat"], r["lng"])


async def _session_places(db: Db, actor: Actor, convo: Convo, now: datetime, is_coach: bool, out: dict[str, ThreadLocation]) -> None:
    if convo["sessionId"] or convo["offeringId"]:
        rows = await db.query(
            repo.SESSION_ROWS,
            [convo["sessionId"], convo["offeringId"], now],
        )
        if is_coach:
            enrolled = (
                {
                    r["id"]
                    for r in await db.query(
                        repo.ENROLLED_SESSIONS,
                        [[r["id"] for r in rows]],
                    )
                }
                if rows
                else set()
            )
        else:
            enrolled = (
                {
                    r["id"]
                    for r in await db.query(
                        repo.ENROLLED_SESSIONS_SQL,
                        [[r["id"] for r in rows], actor["userId"]],
                    )
                }
                if rows
                else set()
            )
        for r in rows:
            if r["id"] not in enrolled:
                continue
            _place(
                out,
                r["id"],
                r["title"],
                r["startsAt"],
                r["endsAt"],
                r["timezone"],
                r["scLat"] if r["courtId"] else r["cLat"],
                r["scLng"] if r["courtId"] else r["cLng"],
            )


async def _event_places(db: Db, actor: Actor, convo: Convo, now: datetime, is_coach: bool, out: dict[str, ThreadLocation]) -> None:
    if convo["eventId"]:
        rows = await db.query(
            repo.EVENT_ROWS,
            [convo["eventId"], now],
        )
        cover = "d.id = ANY(COALESCE(r.day_ids, o.day_ids))"
        if is_coach:
            enrolled = (
                {
                    r["id"]
                    for r in await db.query(
                        repo.enrolled_days_coach_sql(cover),
                        [[r["id"] for r in rows]],
                    )
                }
                if rows
                else set()
            )
        else:
            enrolled = (
                {
                    r["id"]
                    for r in await db.query(
                        repo.enrolled_days_sql(cover),
                        [[r["id"] for r in rows], actor["userId"]],
                    )
                }
                if rows
                else set()
            )
        for r in rows:
            if r["id"] in enrolled:
                _place(out, r["id"], r["title"], r["startsAt"], r["endsAt"], r["timezone"], r["lat"], r["lng"])


async def locations_for_thread(db: Db, actor: Actor, convo: Convo, now: datetime) -> list[ThreadLocation]:
    is_coach = bool(actor["providerId"]) and actor["providerId"] == convo["providerId"]
    out: dict[str, ThreadLocation] = {}
    await _direct_places(db, actor, convo, now, out)
    await _session_places(db, actor, convo, now, is_coach, out)
    await _event_places(db, actor, convo, now, is_coach, out)

    def compare(a: ThreadLocation, b: ThreadLocation) -> int:
        aa = 0 if _parse_iso(a["startsAt"]) <= now else 1
        bb = 0 if _parse_iso(b["startsAt"]) <= now else 1
        return (
            (aa - bb)
            or (1 if _parse_iso(a["startsAt"]) > _parse_iso(b["startsAt"]) else -1 if _parse_iso(a["startsAt"]) < _parse_iso(b["startsAt"]) else 0)
            or (-1 if a["id"] < b["id"] else 1)
        )

    return sorted(out.values(), key=cmp_to_key(compare))


async def hide_thread_date(db: Db, actor: Actor, conversation_id: str, date: str) -> HiddenDate:
    await require_member(db, actor, conversation_id)
    if not CIVIL_DATE.search(date):
        raise fail.bad_request("That date isn’t valid.", {"reason": "date_invalid"})
    await db.query(
        repo.HIDE_DATE,
        [conversation_id, actor["userId"], date],
    )
    return {"hidden": True}


async def restore_thread_date(db: Db, actor: Actor, conversation_id: str, date: str) -> RestoredDate:
    await require_member(db, actor, conversation_id)
    if not CIVIL_DATE.search(date):
        raise fail.bad_request("That date isn’t valid.", {"reason": "date_invalid"})
    await db.query(repo.RESTORE_DATE, [conversation_id, actor["userId"], date])
    return {"restored": True}
