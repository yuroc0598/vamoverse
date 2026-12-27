from __future__ import annotations

import re
from datetime import datetime
from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.chat.repo import class_members as members_repo
from app.domains.chat.repo import class_mode as mode_repo
from app.domains.chat.repo import thread_dates as repo
from app.domains.chat.service.class_members import is_offering_chat
from app.domains.chat.service.class_mode import offering_chat_row, weeks_archived
from app.domains.chat.service.message_details import thread_previews
from app.domains.chat.service.thread_places import as_dt, collect_places
from app.domains.chat.service.threads import load_convo, require_member, sync_member_rows
from app.domains.chat.types import Convo, DatesList, HiddenDate, RestoredDate, ThreadDate, ThreadLocation
from app.shared.time_base import zone_info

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


async def thread_players(db: Db, convo: Convo, now: datetime) -> int | None:
    if convo["sessionId"]:
        rows = await db.query(repo.SESSION_PLAYER_COUNTS, [[convo["sessionId"]]])
        return rows[0]["players"] if rows else 0
    if convo["offeringId"]:
        row: Any = await maybe_one(db, repo.OFFERING_PLAYER_COUNT, [convo["offeringId"], now])
        return row["players"] if row else 0
    if convo["eventId"]:
        row = await maybe_one(db, repo.EVENT_PLAYER_COUNT, [convo["eventId"]])
        return row["players"] if row else 0
    return None


async def _require_class_member(db: Db, actor: Actor, convo: Convo) -> Convo:
    await sync_member_rows(db, convo["id"], convo["kind"])
    await db.query(members_repo.APPLY_MEMBER_EDIT, [convo["id"], actor["userId"]])
    if await maybe_one(db, members_repo.SERIES_MEMBER, [convo["id"], actor["userId"]]):
        return convo
    if convo["offeringId"] and await maybe_one(db, members_repo.OFFERING_MEMBER, [convo["offeringId"], actor["userId"]]):
        return convo
    raise fail.not_found("Conversation")


async def thread_dates(db: Db, actor: Actor, conversation_id: str, now: datetime | None = None, *, archived: bool = False) -> list[ThreadDate]:
    if await is_offering_chat(db, conversation_id):
        loaded = await load_convo(db, conversation_id)
        assert loaded is not None
        convo = await _require_class_member(db, actor, loaded)
    else:
        convo = await require_member(db, actor, conversation_id)
    return await dates_for_thread(db, actor["userId"], convo, now if now is not None else clock.business_now(), archived)


async def thread_dates_page(db: Db, actor: Actor, conversation_id: str, now: datetime | None = None, *, archived: bool = False) -> DatesList:
    if await is_offering_chat(db, conversation_id):
        loaded = await load_convo(db, conversation_id)
        assert loaded is not None
        convo = await _require_class_member(db, actor, loaded)
    else:
        convo = await require_member(db, actor, conversation_id)
    dates = await dates_for_thread(db, actor["userId"], convo, now if now is not None else clock.business_now(), archived)
    if convo["offeringId"] and actor["userId"] == convo["providerUserId"]:
        offering = await offering_chat_row(db, convo["offeringId"])
        if offering:
            return {"dates": dates, "chat": offering["chatMode"], "archiveAfterWeeks": offering["archiveWeeks"]}
    return {"dates": dates}


async def _offering_rows(db: Db, user_id: str, convo: Convo, offering: Any, now: datetime, archived: bool) -> list[ThreadDate]:
    conversation_id = await _series_id(db, convo)
    date_ids = [r["id"] for r in await db.query(mode_repo.DATE_THREADS_ANY, [[convo["offeringId"]]])] if convo["offeringId"] else []
    keys = list(dict.fromkeys([conversation_id, convo["id"], *date_ids]))
    host = user_id == convo["providerUserId"]
    removed = {r["date"] for r in await db.query(repo.REMOVED_DATES_ANY, [keys, user_id])}
    removed_sessions = {r["session_id"] for r in await db.query(repo.REMOVED_SESSIONS_ANY, [keys, user_id])}
    mode_one = offering["chatMode"] == "one"
    weeks = offering["archiveWeeks"]
    today = now.astimezone(zone_info(offering["timezone"])).date()
    edits = {r["threadId"]: r["state"] for r in await db.query(members_repo.VIEWER_EDITS, [convo["offeringId"], user_id])}
    rows = [r for r in await db.query(repo.OFFERING_DATES, [convo["offeringId"], user_id]) if host or r["booked"] or edits.get(r["threadId"]) == "added"]
    counts: dict[str, int] = {}
    if archived and mode_one:
        ids = [r["threadId"] for r in rows if r["threadId"] is not None]
        if ids:
            counts = {r["id"]: r["messages"] for r in await db.query(mode_repo.CHAT_MESSAGE_COUNTS, [ids])}

    def keep(row: Any) -> bool:
        if row["date"] in removed or row["sessionId"] in removed_sessions or edits.get(row["threadId"]) == "removed":
            return False
        old = weeks_archived(row["day"], weeks, today)
        if not archived:
            return not old
        if row["threadId"] is None or (not mode_one and not old):
            return False
        return not mode_one or counts.get(row["threadId"], 0) > 0

    kept = [r for r in rows if keep(r)]
    past_of = {r["sessionId"]: as_dt(r["startsAt"]) < now for r in kept}
    if archived:
        kept.reverse()
    else:
        kept = [r for r in kept if not past_of[r["sessionId"]]] + [r for r in reversed(kept) if past_of[r["sessionId"]]]
    date_ids = list(dict.fromkeys(r["threadId"] for r in kept if r["threadId"] is not None))
    for date_id in date_ids:
        await sync_member_rows(db, date_id, "offering")
    await db.query(members_repo.APPLY_EDIT_LEAVES, [convo["offeringId"]])
    await db.query(members_repo.APPLY_EDIT_JOINS, [convo["offeringId"]])
    member_of = {r["id"] for r in await db.query(repo.DATE_MEMBERS, [date_ids, user_id])} if date_ids else set()
    links = [r["threadId"] if r["threadId"] in member_of and (archived or not mode_one) else None for r in kept]
    previews = await thread_previews(db, user_id, links)
    session_ids = list(dict.fromkeys(r["sessionId"] for r in kept if r["sessionId"]))
    counts = {r["id"]: r["players"] for r in await db.query(repo.SESSION_PLAYER_COUNTS, [session_ids])} if session_ids else {}
    thread_ids = list(dict.fromkeys(link for link in links if link))
    unread = {r["id"]: r["unread"] for r in await db.query(repo.DATE_UNREAD_COUNTS, [thread_ids, user_id])} if thread_ids and not archived else {}
    out: list[ThreadDate] = []
    for r, link in zip(kept, links, strict=True):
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
                archived=archived or mode_one,
                past=past_of[r["sessionId"]],
                players=counts.get(r["sessionId"], 0),
                unread=unread.get(link, 0) if link else 0,
            )
        )
    return out


async def dates_counts(db: Db, user_id: str, convos: list[Convo], now: datetime) -> dict[str, int]:
    out = {c["id"]: 0 for c in convos}
    offerings = [c for c in convos if c["offeringId"]]
    if not offerings:
        return out
    offering_ids = list(dict.fromkeys(c["offeringId"] for c in offerings if c["offeringId"]))
    by_offering = {r["id"]: r for r in await db.query(mode_repo.OFFERING_CHAT_ANY, [offering_ids])}
    series_of = {r["offering_id"]: r["id"] for r in await db.query(mode_repo.SERIES_FIND_ANY, [offering_ids])}

    def _key(c: Convo) -> str:
        return series_of.get(c["offeringId"] or "", c["id"])

    date_of = {}
    for r in await db.query(mode_repo.DATE_THREADS_ANY, [offering_ids]):
        date_of.setdefault(r["offering_id"], []).append(r["id"])
    keys = list(dict.fromkeys([_key(c) for c in offerings] + [c["id"] for c in offerings] + [d for ids in date_of.values() for d in ids]))
    key_offering = {_key(c): c["offeringId"] for c in offerings}
    for c in offerings:
        key_offering.setdefault(c["id"], c["offeringId"])
    for offering_id, ids in date_of.items():
        for d in ids:
            key_offering.setdefault(d, offering_id)
    removed = {(key_offering.get(r["cid"]), r["date"]) for r in await db.query(repo.REMOVED_DATES_ANY, [keys, user_id])}
    removed_sessions = {(key_offering.get(r["cid"]), r["session_id"]) for r in await db.query(repo.REMOVED_SESSIONS_ANY, [keys, user_id])}
    edits = {r["threadId"]: r["state"] for r in await db.query(members_repo.VIEWER_EDITS_ANY, [offering_ids, user_id])}
    dates: dict[str, list[Any]] = {}
    for r in await db.query(repo.OFFERING_DATES_ANY, [offering_ids, user_id]):
        dates.setdefault(r["offeringId"], []).append(r)
    if await maybe_one(db, members_repo.EDITS_EXIST_ANY, [offering_ids]):
        await db.query(members_repo.APPLY_EDIT_LEAVES_ANY, [offering_ids])
        await db.query(members_repo.APPLY_EDIT_JOINS_ANY, [offering_ids])
    for c in offerings:
        offering_id = c["offeringId"]
        offering = by_offering.get(offering_id) if offering_id else None
        if not offering or not offering_id:
            continue
        host = user_id == c["providerUserId"]
        today = now.astimezone(zone_info(offering["timezone"])).date()
        n = 0
        for r in dates.get(offering_id, []):
            if not (host or r["booked"] or edits.get(r["threadId"]) == "added"):
                continue
            if (offering_id, r["date"]) in removed or (offering_id, r["sessionId"]) in removed_sessions or edits.get(r["threadId"]) == "removed":
                continue
            if weeks_archived(r["day"], offering["archiveWeeks"], today):
                continue
            n += 1
        out[c["id"]] = n
    return out


async def dates_for_thread(db: Db, user_id: str, convo: Convo, now: datetime, archived: bool = False) -> list[ThreadDate]:
    conversation_id = convo["id"]
    if convo["offeringId"]:
        offering = await offering_chat_row(db, convo["offeringId"])
        if not offering:
            return []
        return await _offering_rows(db, user_id, convo, offering, now, archived)
    if convo["eventId"]:
        if archived:
            return []
        removed = {r["date"] for r in await db.query(repo.REMOVED_DATES, [conversation_id, user_id])}
        rows = await db.query(
            repo.EVENT_DATES,
            [convo["eventId"], now],
        )
        previews = await thread_previews(db, user_id, [conversation_id])
        day_ids = list(dict.fromkeys(r["dayId"] for r in rows if r["dayId"]))
        counts = {r["id"]: r["players"] for r in await db.query(repo.DAY_PLAYER_COUNTS, [day_ids])} if day_ids else {}
        out: list[ThreadDate] = []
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
                        archived=False,
                        past=as_dt(r["startsAt"]) < now,
                        players=counts.get(r["dayId"], 0),
                        unread=0,
                    )
                )
        return out
    return []


async def locations_for_thread(db: Db, actor: Actor, convo: Convo, now: datetime) -> list[ThreadLocation]:
    return await collect_places(db, actor, convo, now)


async def _series_id(db: Db, convo: Convo) -> str:
    if not convo["offeringId"] or convo["sessionId"] is None:
        return convo["id"]
    found: Any = await maybe_one(db, mode_repo.SERIES_FIND, [convo["offeringId"]])
    return found["id"] if found else convo["id"]


async def hide_thread_date(db: Db, actor: Actor, conversation_id: str, date: str) -> HiddenDate:
    convo = await require_member(db, actor, conversation_id)
    if not CIVIL_DATE.search(date):
        raise fail.bad_request("That date isn’t valid.", {"reason": "date_invalid"})
    await db.query(
        repo.HIDE_DATE,
        [await _series_id(db, convo), actor["userId"], date],
    )
    return {"hidden": True}


async def restore_thread_date(db: Db, actor: Actor, conversation_id: str, date: str) -> RestoredDate:
    convo = await require_member(db, actor, conversation_id)
    if not CIVIL_DATE.search(date):
        raise fail.bad_request("That date isn’t valid.", {"reason": "date_invalid"})
    await db.query(repo.RESTORE_DATE_ANY, [[await _series_id(db, convo), conversation_id], actor["userId"], date])
    return {"restored": True}


async def hide_thread_session(db: Db, actor: Actor, conversation_id: str, session_id: str) -> HiddenDate:
    convo = await require_member(db, actor, conversation_id)
    if not convo["offeringId"] or not await maybe_one(db, repo.OFFERING_SESSION_CHECK, [session_id, convo["offeringId"]]):
        raise fail.not_found("Session")
    await db.query(
        repo.HIDE_SESSION,
        [await _series_id(db, convo), actor["userId"], session_id],
    )
    return {"hidden": True}


async def restore_thread_session(db: Db, actor: Actor, conversation_id: str, session_id: str) -> RestoredDate:
    convo = await require_member(db, actor, conversation_id)
    if not convo["offeringId"] or not await maybe_one(db, repo.OFFERING_SESSION_CHECK, [session_id, convo["offeringId"]]):
        raise fail.not_found("Session")
    await db.query(repo.RESTORE_SESSION_ANY, [[await _series_id(db, convo), conversation_id], actor["userId"], session_id])
    return {"restored": True}
