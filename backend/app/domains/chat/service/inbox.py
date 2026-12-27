from __future__ import annotations

import importlib
from datetime import datetime
from typing import TYPE_CHECKING, Any, TypedDict

from app.core import clock
from app.core.db import Db
from app.domains.accounts.service.names import reader_names
from app.domains.chat.repo import inbox as repo
from app.domains.chat.repo.threads import past_part_sql
from app.domains.chat.service.aliases import assign_pending
from app.domains.chat.service.cohost_cards import cohost_list_line
from app.domains.chat.service.members import hidden_peers, member_label
from app.domains.chat.service.mention_labels import mention_spans_for
from app.domains.chat.service.message_details import group_photo_tiles, viewer_thread_ids
from app.domains.chat.service.subtitles import group_thread_presentation
from app.domains.chat.service.thread_dates import dates_counts
from app.domains.chat.service.threads import ensure_group_threads, load_convos, one_to_one, sync_members
from app.domains.chat.types import EventDates, MentionSpan, Shown, Thread, ThreadListOpts, ViewerThreadIds

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor, ReaderName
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
    twins: dict[str, ReaderName]


async def _override_cohost_lines(db: Db, viewer_id: str, rows: list[Any]) -> None:
    wanted = [r for r in rows if r.get("lastUpdateKind") == "cohost_invite" and r.get("lastSubjectId")]
    if not wanted:
        return
    try:
        cards = importlib.import_module("app.domains.events.service.cohost_invites").cards
    except ImportError:
        return
    found = await cards(db, list(dict.fromkeys(r["lastSubjectId"] for r in wanted)), viewer_id)
    by_host = {c["hostId"]: c for c in found}
    for r in wanted:
        card = by_host.get(r["lastSubjectId"])
        if card is None:
            continue
        line = cohost_list_line(card, viewer_id)
        if line is not None:
            r["lastMessage"] = line


async def _list_sync(db: Db, actor: Actor) -> None:
    await ensure_group_threads(db, actor["userId"])
    stale = await db.query(repo.STALE_THREADS, [actor["userId"], clock.business_now()])
    for t in stale:
        await sync_members(db, t["id"], t["kind"])
    synced = await db.query(repo.SYNCED_THREADS, [actor["userId"]])
    await assign_pending([t["id"] for t in synced], db)


async def _list_audience(db: Db, actor: Actor, rows: list[Any]) -> tuple[dict[str, str], dict[str, EventDates], dict[str, list[Any]], set[str]]:
    presented = await group_thread_presentation(db, [r["id"] for r in rows])
    tiles = await group_photo_tiles(
        db, actor["userId"], [{"id": r["id"], "viewerHost": r["viewerHost"]} for r in rows if not one_to_one(r["kind"]) and not r["ended"]]
    )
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


def _newer(left: Thread, right: Thread) -> Thread:
    if left["lastMessageAt"] is None:
        return right
    if right["lastMessageAt"] is None:
        return left
    if left["lastMessageAt"] >= right["lastMessageAt"]:
        return left
    return right


def _merged_series(primary: Thread, dates: list[Thread]) -> Thread:
    winner = primary
    for row in dates:
        winner = _newer(winner, row)
    merged = Thread(**primary)
    merged["lastMessageAt"] = winner["lastMessageAt"]
    merged["lastMessage"] = winner["lastMessage"]
    merged["lastMessageMine"] = winner["lastMessageMine"]
    merged["lastMessageSender"] = winner["lastMessageSender"]
    merged["unread"] = primary["unread"] + sum(row["unread"] for row in dates)
    merged["needsAction"] = primary["needsAction"] or any(row["needsAction"] for row in dates)
    merged["pinned"] = primary["pinned"] or any(row["pinned"] for row in dates)
    if "mentionSpans" in winner:
        merged["mentionSpans"] = winner["mentionSpans"]
    elif "mentionSpans" in merged:
        del merged["mentionSpans"]
    if "eventDates" in winner:
        merged["eventDates"] = winner["eventDates"]
    elif "eventDates" in merged:
        del merged["eventDates"]
    return merged


async def _collapse_classes(db: Db, actor: Actor, threads: list[Thread], now: datetime) -> list[Thread]:
    by_offering: dict[str, list[tuple[int, Thread]]] = {}
    rest: list[tuple[int, Thread]] = []
    for index, thread in enumerate(threads):
        if thread["kind"] == "offering" and thread["offeringId"]:
            by_offering.setdefault(thread["offeringId"], []).append((index, thread))
        else:
            rest.append((index, thread))
    out: list[tuple[int, Thread]] = list(rest)
    pending: list[tuple[int, Thread, str]] = []
    for rows in by_offering.values():
        series = next((row for _, row in rows if row["sessionId"] is None), None)
        dates = [row for _, row in rows if row["sessionId"] is not None]
        first = min(index for index, _ in rows)
        if series is None and not dates:
            continue
        if series is None:
            ordered = sorted(dates, key=lambda row: row["id"])
            newest: Thread | None = None
            for row in ordered:
                newest = row if newest is None else _newer(newest, row)
            assert newest is not None
            primary = newest
        else:
            primary = series
        merged = _merged_series(primary, [row for _, row in rows if row["id"] != primary["id"]])
        pending.append((first, merged, primary["id"]))
    convos = {c["id"]: c for c in await load_convos(db, [pid for _, _, pid in pending])} if pending else {}
    counts = await dates_counts(db, actor["userId"], list(convos.values()), now) if convos else {}
    for first, merged, pid in pending:
        merged["datesCount"] = counts.get(pid, 0)
        out.append((first, merged))
    out.sort(key=lambda pair: pair[0])
    pinned = [pair for pair in out if pair[1]["pinned"]]
    unpinned = [pair for pair in out if not pair[1]["pinned"]]

    pinned.sort(key=lambda pair: pair[0])

    def _ordered(group: list[tuple[int, Thread]]) -> list[tuple[int, Thread]]:
        dated = [pair for pair in group if pair[1]["lastMessageAt"] is not None]
        undated = [pair for pair in group if pair[1]["lastMessageAt"] is None]
        dated.sort(key=lambda pair: str(pair[1]["lastMessageAt"]), reverse=True)
        return dated + undated

    return [thread for _, thread in pinned + _ordered(unpinned)]


def _present_row(r: Any, actor: Actor, ctx: _RowContext) -> Thread:
    next_session = _row_next(r, ctx["nextByOffering"], ctx["nextDayByEvent"])
    peer = r["peerId"]
    twin = ctx["twins"].get(peer) if peer else None
    shown_username = (
        r["otherUsername"]
        if r["kind"] == "pair"
        else (None if r["kind"] != "direct" else (r["directUsername"] if actor["userId"] == r["providerUserId"] else r["coachUsername"]))
    )
    show_username = bool(twin and twin["showUsername"] and shown_username)
    sender = None
    user_text = r["lastMessageKind"] in ("text", "location", "contact")
    other_sender = r["lastSenderId"] and r["lastSenderId"] != actor["userId"]
    if user_text and other_sender and r["kind"] not in ("direct", "pair"):
        shown = Shown(
            mine=False,
            host=bool(r["lastSenderHost"]),
            showName=bool(r["lastSenderShow"]),
            alias=r["lastSenderAlias"],
            name=r["lastSenderName"] or "",
            username=None,
            photoUrl=None,
        )
        sender = member_label(bool(r["viewerHost"]), shown)
    thread = Thread(
        id=r["id"],
        kind=r["kind"],
        title=_row_title(r, actor),
        username=shown_username,
        showUsername=show_username,
        secondName=f"@{shown_username}" if show_username and shown_username else None,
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
        lastMessageSender=sender,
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
        datesCount=None,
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
    now = "now()" if at is None else "COALESCE($2::timestamptz, now())"
    archived = repo.list_archived_sql(now, bool(opts and opts.get("includeArchived")))
    params: list[Any] = [actor["userId"]] if at is None else [actor["userId"], at]
    unread_archived = repo.archived_row_sql(now)
    rows = await db.query(repo.list_threads_sql(past, archived, unread_archived), params)
    classes = {r["offeringId"] for r in rows if r["sessionId"]} - {r["offeringId"] for r in rows if not r["sessionId"]}
    if classes:
        general = repo.general_chats_sql(f"${len(params) + 1}")
        rows += await db.query(repo.list_threads_sql(past, archived, unread_archived, general), [*params, sorted(classes)])
    await _override_cohost_lines(db, actor["userId"], rows)
    subtitles, event_dates, tiles, hidden = await _list_audience(db, actor, rows)
    now = at if at is not None else clock.business_now()
    next_by_offering, next_day_by_event, viewer_ids = await _list_schedule(db, actor, rows, now)
    block_by_thread, preview_spans = await _list_blocks(db, actor, rows)
    peers = list(dict.fromkeys(r["peerId"] for r in rows if r["peerId"]))
    twins = await reader_names(db, actor["userId"], peers)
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
        "twins": twins,
    }
    threads = [_present_row(r, actor, ctx) for r in rows]
    return await _collapse_classes(db, actor, threads, now)
