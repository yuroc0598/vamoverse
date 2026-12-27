from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Literal, overload

from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.chat.repo import group_details as repo
from app.domains.chat.service.cursor import parse_cursor
from app.domains.chat.service.members import member_label, member_photo, member_taps, shown_as_of
from app.domains.chat.service.mention_labels import mention_spans_for
from app.domains.chat.service.subtitles import weekly_text
from app.domains.chat.service.threads import is_host, one_to_one, require_member, sees_all_names
from app.shared.events_format import event_date_range
from app.shared.time import format_date_time
from app.shared.wording import MESSAGE_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.chat.types import (
        AnnouncementItem,
        AnnouncementsPage,
        DetailsMember,
        Facts,
        GroupDetails,
        MemberSubject,
        OwnDetails,
        PinItem,
        PinsPage,
        PlaceRef,
        RecordAuthor,
        Shown,
        Viewer,
    )

GROUP_RECORDS_PAGE = 20

GROUP_RECORDS_MAX = 50

GROUP_DETAILS_MEMBER_LIMIT = 100


async def own_details(db: Db, conversation_id: str, lock: bool = False) -> OwnDetails | None:
    return await maybe_one(db, repo.own_details_sql(lock), [conversation_id])


def shown_time(own: OwnDetails | None, facts: Facts) -> str | None:
    return own["timeText"] if own is not None and own["timeText"] is not None else facts["time"]


def shown_place(own: OwnDetails | None, facts: Facts) -> PlaceRef | None:
    if own is not None and own["placeName"]:
        return {"name": own["placeName"], "note": own["placeNote"]}
    return facts["place"]


def shown_description(own: OwnDetails | None, facts: Facts) -> str | None:
    if own is not None and own["description"] == "":
        return None
    if own is not None and own["description"] is not None:
        return own["description"]
    return facts["description"]


async def facts_for(db: Db, kind: Literal["group", "offering", "event"], conversation_id: str, at: datetime | None = None) -> Facts:
    if kind == "offering":
        row = await maybe_one(db, repo.offering_facts_sql(at is not None), [conversation_id] if at is None else [conversation_id, at])
        if row is None:
            return {"time": None, "place": None, "description": None, "audience": None}
        weekly = weekly_text(row["weekdays"], row["startTime"]) if row["weekdays"] and row["startTime"] and row["every"] == 1 else None
        moment = weekly if weekly is not None else (format_date_time(row["firstAt"], row["timezone"]) if row["firstAt"] is not None else None)
        return {
            "time": moment,
            "place": {"name": row["placeName"], "note": row["placeNote"]} if row["placeName"] else None,
            "description": row["description"],
            "audience": row["audience"],
        }
    if kind == "event":
        row = await maybe_one(db, repo.EVENT_FACTS, [conversation_id])
        if row is None:
            return {"time": None, "place": None, "description": None, "audience": None}
        return {
            "time": event_date_range(row["startDate"], row["endDate"]) if row["startDate"] and row["endDate"] else None,
            "place": {"name": row["placeName"], "note": row["placeNote"]} if row["placeName"] else None,
            "description": row["description"],
            "audience": row["audience"],
        }
    return {"time": None, "place": None, "description": None, "audience": None}


async def _present_authors(db: Db, conversation_id: str, viewer: Viewer, author_ids: list[str | None]) -> dict[str, RecordAuthor]:
    ids = list(dict.fromkeys(author_id for author_id in author_ids if author_id is not None))
    out: dict[str, RecordAuthor] = {}
    if not ids:
        return out
    rows = await db.query(repo.AUTHORS_SQL, [conversation_id, ids])
    for row in rows:
        if row["deleted"]:
            out[row["userId"]] = {"label": MESSAGE_COPY["deletedAccount"], "photoUrl": None, "coach": False, "shownAs": "alias"}
            continue
        shown: Shown = {
            "host": row["host"],
            "showName": bool(row["showName"]) if row["active"] else False,
            "alias": row["alias"],
            "name": row["name"],
            "photoUrl": row["photoUrl"],
            "mine": row["userId"] == viewer["actor"]["userId"],
        }
        lens = viewer["viewerHost"] if row["active"] else viewer["owner"]
        out[row["userId"]] = {
            "label": member_label(lens, shown),
            "photoUrl": member_photo(lens, shown),
            "coach": row["host"],
            "shownAs": shown_as_of(lens, shown),
        }
    return out


async def pins_page(db: Db, conversation_id: str, viewer: Viewer, after: str | None, limit: int) -> PinsPage:
    cursor = parse_cursor(after)
    rows = await db.query(
        repo.pins_sql(cursor is not None),
        [conversation_id, limit + 1, cursor["at"] if cursor else None, cursor["id"] if cursor else None, viewer["actor"]["userId"]],
    )
    page = rows[:limit]
    authors = await _present_authors(db, conversation_id, viewer, [row["authorId"] for row in page])
    spans = await mention_spans_for(
        db,
        conversation_id,
        viewer["actor"]["userId"],
        viewer["viewerHost"],
        [{"key": row["id"], "messageId": row["jumpId"], "body": row["body"]} for row in page if row["jumpId"]],
    )
    items: list[PinItem] = []
    for row in page:
        author = authors.get(row["authorId"]) if row["authorId"] else None
        if author is None:
            continue
        item: PinItem = {
            "id": row["id"],
            "kind": row["kind"],
            "label": "Announcement" if row["kind"] == "announcement" else "Pinned message",
            "text": row["body"],
            "sentAt": row["sentAt"],
            "author": author,
            "jump": {"messageId": row["jumpId"]} if row["jumpId"] else None,
        }
        if row["id"] in spans:
            item["mentionSpans"] = spans[row["id"]]
        items.append(item)
    return {"items": items, "next": f"{page[-1]['cursor']}~{page[-1]['id']}" if len(rows) > limit else None}


async def announcements_page(db: Db, conversation_id: str, viewer: Viewer, after: str | None, limit: int) -> AnnouncementsPage:
    cursor = parse_cursor(after)
    rows = await db.query(
        repo.announcements_sql(cursor is not None),
        [conversation_id, limit + 1, cursor["at"] if cursor else None, cursor["id"] if cursor else None, viewer["actor"]["userId"]],
    )
    page = rows[:limit]
    authors = await _present_authors(db, conversation_id, viewer, [row["authorId"] for row in page])
    spans = await mention_spans_for(
        db,
        conversation_id,
        viewer["actor"]["userId"],
        viewer["viewerHost"],
        [{"key": row["id"], "messageId": row["jumpId"], "body": row["body"]} for row in page if row["jumpId"]],
    )
    items: list[AnnouncementItem] = []
    for row in page:
        author = authors.get(row["authorId"]) if row["authorId"] else None
        if author is None:
            continue
        item: AnnouncementItem = {
            "id": row["id"],
            "label": "Announcement",
            "text": row["body"],
            "sentAt": row["sentAt"],
            "pinned": row["pinned"],
            "author": author,
            "jump": {"messageId": row["jumpId"]} if row["jumpId"] else None,
        }
        if row["id"] in spans:
            item["mentionSpans"] = spans[row["id"]]
        items.append(item)
    return {"items": items, "next": f"{page[-1]['cursor']}~{page[-1]['id']}" if len(rows) > limit else None}


async def require_still_reader(db: Db, conversation_id: str, user_id: str) -> None:
    row = await maybe_one(db, repo.STILL_READER_SQL, [conversation_id, user_id])
    if not row or not row["ok"]:
        raise fail.not_found("Conversation")


@overload
async def group_records(db: Db, actor: Actor, conversation_id: str, which: Literal["pins"], after: str | None, limit: int | None = None) -> PinsPage: ...


@overload
async def group_records(
    db: Db, actor: Actor, conversation_id: str, which: Literal["announcements"], after: str | None, limit: int | None = None
) -> AnnouncementsPage: ...


async def group_records(
    db: Db, actor: Actor, conversation_id: str, which: Literal["pins", "announcements"], after: str | None, limit: int | None = None
) -> PinsPage | AnnouncementsPage:
    convo = await require_member(db, actor, conversation_id)
    if one_to_one(convo["kind"]):
        raise fail.bad_request(MESSAGE_COPY["onlyGroups"])
    viewer_host_of = await is_host(db, convo, actor["userId"])
    viewer: Viewer = {"actor": actor, "viewerHost": viewer_host_of, "owner": actor["userId"] == convo["providerUserId"]}
    bounded = min(max(int(limit if limit is not None else GROUP_RECORDS_PAGE), 1), GROUP_RECORDS_MAX)
    if which == "pins":
        page = await pins_page(db, conversation_id, viewer, after, bounded)
    else:
        page = await announcements_page(db, conversation_id, viewer, after, bounded)
    await require_still_reader(db, conversation_id, actor["userId"])
    return page


async def _family_count(db: Db, kind: str, juniors: bool, conversation_id: str) -> int:
    if not juniors:
        return 0
    sql = repo.FAMILIES_OFFERING if kind == "offering" else repo.FAMILIES_EVENT if kind == "event" else None
    if sql is None:
        return 0
    return (await maybe_one(db, sql, [conversation_id]) or {"n": 0})["n"]


async def group_details(db: Db, actor: Actor, conversation_id: str, at: datetime | None = None) -> GroupDetails:
    convo = await require_member(db, actor, conversation_id)
    kind = convo["kind"]
    if kind in ("direct", "pair"):
        raise fail.bad_request(MESSAGE_COPY["onlyGroups"])
    if kind == "adult_group":
        raise fail.not_found("Group")
    past = await maybe_one(
        db, repo.past_sql("now()" if at is None else "COALESCE($2::timestamptz, now())"), [conversation_id] if at is None else [conversation_id, at]
    )
    ended = bool(past["past"]) if past else False
    facts = await facts_for(db, kind, conversation_id, at)
    own = await own_details(db, conversation_id)
    viewer_host = await is_host(db, convo, actor["userId"])
    names_host = sees_all_names(convo, viewer_host, actor["userId"])
    viewer_coach = actor["userId"] == convo["providerUserId"]
    viewer: Viewer = {"actor": actor, "viewerHost": viewer_host, "owner": actor["userId"] == convo["providerUserId"]}
    pins = await pins_page(db, conversation_id, viewer, None, GROUP_RECORDS_PAGE)
    announcements = await announcements_page(db, conversation_id, viewer, None, GROUP_RECORDS_PAGE)
    roster = await db.query(repo.ROSTER_SQL, [conversation_id, GROUP_DETAILS_MEMBER_LIMIT])
    totals = (await maybe_one(db, repo.TOTALS_SQL, [conversation_id])) or {"total": 0, "others": 0}
    subjects: list[MemberSubject] = []
    for row in roster:
        subject_shown: Shown = {
            "mine": row["userId"] == actor["userId"],
            "host": row["host"],
            "showName": row["showName"],
            "alias": row["alias"],
            "name": row["name"],
            "photoUrl": row["photoUrl"],
        }
        subjects.append({"userId": row["userId"], "shownAs": shown_as_of(names_host, subject_shown)})
    taps = await member_taps(db, actor, subjects)
    members: list[DetailsMember] = []
    for row in roster:
        shown: Shown = {
            "mine": row["userId"] == actor["userId"],
            "host": row["host"],
            "showName": row["showName"],
            "alias": row["alias"],
            "name": row["name"],
            "photoUrl": row["photoUrl"],
        }
        shown_as = shown_as_of(names_host, shown)
        entry = taps.get(row["userId"])
        members.append(
            {
                "label": member_label(names_host, shown),
                "photoUrl": member_photo(names_host, shown),
                "me": shown["mine"],
                "coach": row["host"],
                "shownAs": shown_as,
                "profile": entry["profile"] if shown_as == "real" and entry else None,
                "tap": entry["tap"] if entry else None,
            }
        )
    juniors = facts["audience"] == "juniors"
    family_count = await _family_count(db, kind, juniors, conversation_id)
    response: GroupDetails = {
        "threadId": conversation_id,
        "kind": kind,
        "title": convo["title"],
        "ended": ended,
        "time": shown_time(own, facts),
        "place": shown_place(own, facts),
        "description": shown_description(own, facts),
        "plan": own["plan"] if own else None,
        "pins": pins,
        "announcements": announcements,
        "members": members,
        "memberCount": totals["others"],
        "membersTruncated": totals["total"] > GROUP_DETAILS_MEMBER_LIMIT,
        "juniors": juniors,
        "familyCount": family_count,
        "can": {"edit": viewer_coach and not ended, "announce": viewer_coach and not ended, "pin": viewer_coach and not ended},
        "unavailable": ("photos",),
    }
    await require_still_reader(db, conversation_id, actor["userId"])
    return response
