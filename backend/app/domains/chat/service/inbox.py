from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any, TypedDict

from app.core import clock
from app.core.db import Db
from app.domains.chat.repo import inbox as repo
from app.domains.chat.repo.threads import past_part_sql
from app.domains.chat.service.members import hidden_peers
from app.domains.chat.service.mention_labels import mention_spans_for
from app.domains.chat.service.message_details import group_photo_tiles, viewer_thread_ids
from app.domains.chat.service.subtitles import group_thread_presentation
from app.domains.chat.service.threads import ensure_group_threads, one_to_one, sync_members
from app.domains.chat.types import EventDates, MentionSpan, Thread, ThreadListOpts, ViewerThreadIds

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.chat.types import BlockPair


class _RowContext(TypedDict):
    subtitles: dict[str, str]
    eventDates: dict[str, EventDates]
    tiles: dict[str, list[Any]]
    hidden: set[str]
    nextByOffering: dict[str, str]
    nextDayByEvent: dict[str, str]
    viewerIds: ViewerThreadIds
    blockByThread: dict[str, dict[str, bool]]
    previewSpans: dict[str, list[MentionSpan]]


async def _list_sync(db: Db, actor: Actor) -> None:
    await ensure_group_threads(db, actor["userId"])
    synced = await db.query(
        repo.SYNCED_THREADS,
        [actor["userId"]],
    )
    for t in synced:
        await sync_members(db, t["id"], t["kind"])


async def _list_audience(db: Db, actor: Actor, rows: list[Any]) -> tuple[dict[str, str], dict[str, EventDates], dict[str, list[Any]], set[str]]:
    presented = await group_thread_presentation(db, [r["id"] for r in rows])
    tiles = await group_photo_tiles(db, actor["userId"], [{"id": r["id"], "viewerHost": r["viewerHost"]} for r in rows if not one_to_one(r["kind"])])
    hidden = await hidden_peers(db, actor["userId"], [r["peerId"] for r in rows if r["peerId"]])
    return presented["subtitles"], presented["eventDates"], tiles, hidden


async def _list_schedule(db: Db, actor: Actor, rows: list[Any], now: datetime) -> tuple[dict[str, str], dict[str, str], ViewerThreadIds]:
    offering_ids = list(dict.fromkeys(r["offeringId"] for r in rows if r["kind"] == "offering" and r["offeringId"]))
    next_by_offering = (
        {
            r["offeringId"]: r["id"]
            for r in await db.query(
                repo.NEXT_SESSIONS,
                [offering_ids, now],
            )
        }
        if offering_ids
        else {}
    )
    event_ids = list(dict.fromkeys(r["eventId"] for r in rows if r["kind"] == "event" and r["eventId"]))
    next_day_by_event = (
        {
            r["eventId"]: r["id"]
            for r in await db.query(
                repo.NEXT_DAYS,
                [event_ids, now],
            )
        }
        if event_ids
        else {}
    )
    viewer_ids = await viewer_thread_ids(db, actor["userId"], list(next_by_offering.values()), next_day_by_event)
    return next_by_offering, next_day_by_event, viewer_ids


def _block_other(row: Any, viewer: str) -> str:
    if row["kind"] == "pair":
        return next(u for u in (row["pairUserA"], row["pairUserB"]) if u != viewer)
    other = row["directUserId"] if viewer == row["providerUserId"] else row["providerUserId"]
    assert other is not None
    return other


def _fresh(pairs: dict[str, BlockPair], other: str) -> bool:
    found = pairs.get(other, {})
    return not found.get("mine") and not found.get("theirs")


async def _list_blocks(db: Db, actor: Actor, rows: list[Any]) -> tuple[dict[str, dict[str, bool]], dict[str, list[MentionSpan]]]:
    block_by_thread: dict[str, dict[str, bool]] = {}
    ones = [r for r in rows if r["kind"] == "direct" or r["kind"] == "pair"]
    if ones:
        viewer = actor["userId"]
        each = [(r, _block_other(r, viewer)) for r in ones]
        others = list(dict.fromkeys(other for _, other in each))
        pairs = {r["other"]: r for r in await db.query(repo.BLOCK_PAIRS, [viewer, others])}
        directs = [r for r in ones if r["kind"] == "direct"]
        for r in directs:
            assert r["providerId"] is not None and r["directUserId"] is not None
        providers = [r["providerId"] for r in directs]
        families = [r["directUserId"] for r in directs]
        coaches = {(r["provider"], r["family"]) for r in await db.query(repo.COACH_BLOCKS, [providers, families])}
        bare = list(dict.fromkeys(other for r, other in each if r["kind"] == "pair" and _fresh(pairs, other)))
        crossed = {r["other"] for r in await db.query(repo.CROSS_BLOCKS, [viewer, bare])} if bare else set()
        for r, other in each:
            found = pairs.get(other, {})
            coach_side = viewer == r["providerUserId"]
            coach_blocked = (r["providerId"], r["directUserId"]) in coaches if r["kind"] == "direct" else False
            mine = bool(found.get("mine") or (coach_side and coach_blocked))
            theirs = bool(found.get("theirs") or ((not coach_side) and coach_blocked) or (other in crossed))
            coach = viewer == r["providerUserId"]
            block_by_thread[r["id"]] = {"canBlock": bool(coach or not theirs), "iBlocked": mine}
    previews = [r for r in rows if not one_to_one(r["kind"]) and r["lastMessageKind"] == "text" and r["lastMessageId"] and r["lastMessage"]]
    preview_span_threads = (
        {
            r["id"]
            for r in await db.query(
                repo.PREVIEW_SPAN_THREADS,
                [[r["id"] for r in previews], [r["lastMessageId"] for r in previews]],
            )
        }
        if previews
        else set()
    )
    preview_spans: dict[str, list[MentionSpan]] = {}
    for r in previews:
        if r["id"] not in preview_span_threads:
            continue
        spans = await mention_spans_for(
            db, r["id"], actor["userId"], r["viewerHost"], [{"key": r["id"], "messageId": r["lastMessageId"], "body": r["lastMessage"]}]
        )
        found = spans.get(r["id"])
        if found:
            preview_spans[r["id"]] = found
    return block_by_thread, preview_spans


def _row_title(r: Any, actor: Actor) -> str:
    if r["kind"] == "pair":
        return r["otherName"] or ""
    if r["kind"] != "direct":
        return r["title"]
    if actor["userId"] == r["providerUserId"]:
        return r["directName"] if r["directName"] is not None else r["title"]
    return r["coachName"] if r["coachName"] is not None else ""


def _row_photo(r: Any, actor: Actor, hidden: set[str]) -> str | None:
    if r["peerId"] and r["peerId"] in hidden:
        return None
    if r["kind"] == "pair":
        return r["otherPhoto"]
    if r["kind"] != "direct":
        return None
    return r["directPhoto"] if actor["userId"] == r["providerUserId"] else r["coachPhoto"]


def _row_next(r: Any, next_by_offering: dict[str, str], next_day_by_event: dict[str, str]) -> str | None:
    if r["kind"] == "offering" and r["offeringId"]:
        return next_by_offering.get(r["offeringId"])
    if r["kind"] == "event" and r["eventId"]:
        return next_day_by_event.get(r["eventId"])
    return None


def _present_row(r: Any, actor: Actor, ctx: _RowContext) -> Thread:
    next_session = _row_next(r, ctx["nextByOffering"], ctx["nextDayByEvent"])
    thread = Thread(
        id=r["id"],
        kind=r["kind"],
        title=_row_title(r, actor),
        username=r["otherUsername"]
        if r["kind"] == "pair"
        else (None if r["kind"] != "direct" else (r["directUsername"] if actor["userId"] == r["providerUserId"] else r["coachUsername"])),
        photoUrl=_row_photo(r, actor, ctx["hidden"]),
        subtitle=ctx["subtitles"].get(r["id"]),
        providerId=r["providerId"],
        mode=r["mode"],
        muted=r["muted"],
        notifyTier=r["notifyTier"],
        muteUntil=r["muteUntil"],
        muteChoice=r["muteChoice"],
        past=r["past"],
        lastMessageAt=r["lastMessageAt"],
        lastMessage=r["lastMessage"],
        lastMessageMine=r["lastMessageMine"],
        photoTiles=ctx["tiles"].get(r["id"], []),
        unread=r["unread"],
        needsAction=r["needsAction"],
        swipeLeft="delete",
        canBlock=ctx["blockByThread"].get(r["id"], {}).get("canBlock", False),
        iBlocked=ctx["blockByThread"].get(r["id"], {}).get("iBlocked", False),
        offeringId=r["offeringId"],
        eventId=r["eventId"],
        sessionId=r["sessionId"],
        sessionStartsAt=r["sessionStartsAt"],
        sessionEndsAt=r["sessionEndsAt"],
        sessionTimezone=r["sessionTimezone"],
        optionId=None,
        nextOccurrenceSessionId=next_session,
        viewerBookingId=ctx["viewerIds"]["bookingBySession"].get(next_session) if r["kind"] == "offering" and r["offeringId"] and next_session else None,
        viewerRegistrationId=ctx["viewerIds"]["regByEvent"].get(r["eventId"]) if r["kind"] == "event" and r["eventId"] else None,
        pinned=r["pinnedAt"] is not None,
    )
    if r["id"] in ctx["previewSpans"]:
        thread["mentionSpans"] = ctx["previewSpans"][r["id"]]
    if r["id"] in ctx["eventDates"]:
        thread["eventDates"] = ctx["eventDates"][r["id"]]
    return thread


async def list_threads(db: Db, actor: Actor, at: datetime | None = None, opts: ThreadListOpts | None = None) -> list[Thread]:
    await _list_sync(db, actor)
    past = past_part_sql() if at is None else past_part_sql("COALESCE($2::timestamptz, now())")
    archived = (
        "(c.archived_at IS NULL OR (c.kind = 'offering' AND c.session_id IS NOT NULL))" if opts and opts.get("includeArchived") else "c.archived_at IS NULL"
    )
    params: list[Any] = [actor["userId"]] if at is None else [actor["userId"], at]
    rows = await db.query(
        repo.list_threads_sql(past, archived),
        params,
    )
    subtitles, event_dates, tiles, hidden = await _list_audience(db, actor, rows)
    now = at if at is not None else clock.business_now()
    next_by_offering, next_day_by_event, viewer_ids = await _list_schedule(db, actor, rows, now)
    block_by_thread, preview_spans = await _list_blocks(db, actor, rows)
    ctx: _RowContext = {
        "subtitles": subtitles,
        "eventDates": event_dates,
        "tiles": tiles,
        "hidden": hidden,
        "nextByOffering": next_by_offering,
        "nextDayByEvent": next_day_by_event,
        "viewerIds": viewer_ids,
        "blockByThread": block_by_thread,
        "previewSpans": preview_spans,
    }
    return [_present_row(r, actor, ctx) for r in rows]
