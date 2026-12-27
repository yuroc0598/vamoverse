from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any

from app.core import clock, text
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.core.paging import PageRequest
from app.domains.accounts.service.names import reader_names
from app.domains.accounts.service.players import display_age
from app.domains.app_info.flags import report_v3_enabled
from app.domains.chat.repo import reading as repo
from app.domains.chat.service.called_off import as_read, require_reader
from app.domains.chat.service.members import (
    book_them_in,
    family_players,
    member_label,
    member_photo,
    member_username,
    profile_targets,
    shown_as_of,
)
from app.domains.chat.service.mention_labels import mention_spans_for
from app.domains.chat.service.message_contacts import resolve_contacts
from app.domains.chat.service.message_details import thread_needs_action, update_lookups, viewer_thread_ids
from app.domains.chat.service.message_extras import Lookups, Renames, can_for, chat_mode_body, quotes_for, reactions_for, ref_names, substitute
from app.domains.chat.service.parent_kids import parent_kids
from app.domains.chat.service.person_spans import person_spans
from app.domains.chat.service.reading_rows import broadcast_mark_for, broadcast_marks, cards_for_read, peer_children, row_face_ok, row_update, shown_for
from app.domains.chat.service.sending import block_state, group_send_block, send_blocker, send_refusal
from app.domains.chat.service.starting import provider_start_refusal
from app.domains.chat.service.subtitles import group_subtitles
from app.domains.chat.service.thread_dates import dates_for_thread, locations_for_thread, next_event_day, next_occurrence_session, thread_players
from app.domains.chat.service.threads import (
    group_report_access,
    is_host,
    kids_visible,
    load_convo,
    may_pin_in,
    one_to_one,
    other_of,
    pins_for_thread,
    require_member,
    sees_all_names,
)
from app.domains.chat.types import (
    BlockState,
    Convo,
    MemberSubject,
    MemberView,
    MentionSource,
    MentionSpan,
    Message,
    MessageContact,
    MessageRow,
    PersonSpan,
    ProfileTarget,
    SpanPerson,
    SpanPronoun,
    ThreadLocation,
    ThreadMessages,
    ThreadPeer,
    ThreadPeerChild,
    ThreadView,
    ViewerThreadIds,
)
from app.domains.connections.service.follows import pair_state
from app.domains.students.service.blocks import either_blocked
from app.shared.names import first_name
from app.shared.wording import MESSAGE_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor


def message_rows(rows: list[Any]) -> list[MessageRow]:
    return [MessageRow(**r) for r in rows]


async def _sender_lookups(
    db: Db, actor: Actor, convo: Convo, direct: bool, viewer_host: bool, rows: list[MessageRow]
) -> tuple[dict[str, ProfileTarget | None], dict[str, list[MentionSpan]], set[str], set[str]]:
    peer_ids = list(dict.fromkeys(r["senderUserId"] for r in rows if r["kind"] == "text" and not r["mine"] and r["senderUserId"])) if direct else []
    authorized_peers = {r["id"] for r in await db.query(repo.AUTHORIZED_SQL, [actor["userId"], peer_ids])} if peer_ids else set()

    def face_ok(r: MessageRow) -> bool:
        return not direct or r["mine"] or (r["senderUserId"] is not None and r["senderUserId"] in authorized_peers)

    subjects: list[MemberSubject] = [
        {"userId": r["senderUserId"], "shownAs": "real" if direct else shown_as_of(viewer_host, shown_for(r))}
        for r in rows
        if r["kind"] in ("text", "location", "contact") and r["senderUserId"] and face_ok(r)
    ]
    targets = await profile_targets(db, actor["userId"], subjects)
    mentions: list[MentionSource] = [{"key": r["id"], "messageId": r["id"], "body": r["body"]} for r in rows if r["kind"] == "text"]
    spans = {} if direct else await mention_spans_for(db, convo["id"], actor["userId"], viewer_host, mentions)
    text_ids = [r["id"] for r in rows if r["kind"] == "text"]
    announced = set() if direct or not text_ids else {a["id"] for a in await db.query(repo.ANNOUNCED_MESSAGES, [convo["id"], text_ids])}
    return targets, spans, announced, authorized_peers


async def _span_lookups(db: Db, actor: Actor, convo: Convo, rows: list[MessageRow], renamed: Renames) -> Lookups:
    contacts = await resolve_contacts(db, actor, rows)
    span_ids = [x for x in [convo["providerUserId"], convo["directUserId"] if convo["kind"] == "direct" else None] if x]
    span_names = await db.query(repo.SPAN_NAMES, [span_ids]) if span_ids else []
    span_by_id = {n["id"]: n["name"] for n in span_names}
    span_people: list[SpanPerson] = [{"userId": user_id, "name": span_by_id[user_id]} for user_id in span_ids if span_by_id.get(user_id)]
    span_viewer: SpanPerson = {"userId": actor["userId"], "name": actor["displayName"]}
    span_map: dict[str, list[PersonSpan]] = {}
    for r in rows:
        if r["kind"] == "text":
            continue
        family_id = convo["directUserId"] if convo["kind"] == "direct" else None
        family_name = span_by_id.get(family_id) if family_id else None
        stripped = text.trim(family_name or "")
        family_word = (text.split_words(stripped) or [stripped])[0]
        they: list[SpanPronoun] = [{"word": "they", "userId": family_id or "", "name": family_word}]
        pronouns = they if r["updateKind"] == "payment_sent" and r["audience"] == "coach" and family_id and family_name else None
        span_map[r["id"]] = person_spans(substitute(r["body"], renamed.get(r["id"], {})), span_people, span_viewer, pronouns)
    return contacts, span_map


async def present_messages(db: Db, actor: Actor, convo: Convo, rows: list[MessageRow]) -> list[Message]:
    direct = one_to_one(convo["kind"])
    viewer_host = await is_host(db, convo, actor["userId"])
    names_host = sees_all_names(convo, viewer_host, actor["userId"])
    targets, spans, announced, authorized_peers = await _sender_lookups(db, actor, convo, direct, viewer_host, rows)
    buttons, pay_ids, invite_states, invite_kinds = await update_lookups(db, rows)
    renamed = await ref_names(db, actor["userId"], rows)
    contacts, span_map = await _span_lookups(db, actor, convo, rows, renamed)
    quotes = await quotes_for(db, convo, actor["userId"], names_host, rows)
    reactions = await reactions_for(db, actor["userId"], [r["id"] for r in rows])
    writable = await send_blocker(db, actor, convo) is None
    may_pin = not direct and may_pin_in(convo, actor["userId"])
    broadcasts = await broadcast_marks(db, convo["id"], rows)
    cards = await cards_for_read(db, actor["userId"], rows)
    sender_kids = await parent_kids(db, convo, [r["senderUserId"] for r in rows if r["senderUserId"]]) if viewer_host else {}
    if direct and sender_kids:
        for sid in [s for s in sender_kids if not await kids_visible(db, actor["userId"], s)]:
            del sender_kids[sid]
    out: list[Message] = []
    for r in rows:
        shown = shown_for(r)
        deleted = r["deletedAt"] is not None
        body = r["body"]
        if r["systemKind"] == "chat_mode":
            body = chat_mode_body(body, r["mine"], r["name"])
        elif r["id"] in renamed:
            body = substitute(body, renamed[r["id"]])
        rich = (r["kind"] == "location" or r["kind"] == "contact") and not deleted
        update = row_update(r, buttons, pay_ids, invite_states, invite_kinds, cards)
        if r["kind"] != "text" and not rich:
            sender_name = ""
            sender_username = None
            sender_photo = None
        elif direct:
            sender_name = shown["name"]
            sender_username = r["username"] if row_face_ok(direct, r, authorized_peers) else None
            sender_photo = r["photoUrl"] if row_face_ok(direct, r, authorized_peers) else None
        else:
            sender_name = member_label(names_host, shown)
            sender_username = member_username(names_host, shown)
            sender_photo = member_photo(names_host, shown)
        message = Message(
            id=r["id"],
            sentVia=r["sentVia"] if r["mine"] else None,
            mentionsMe=r["mentionsMe"],
            kind=r["kind"] if r["kind"] in ("location", "contact") and not deleted else ("text" if r["kind"] == "text" or deleted else "system"),
            body=body,
            createdAt=r["createdAt"],
            mine=r["mine"],
            fromCoach=r["host"],
            senderName=sender_name,
            senderUsername=sender_username,
            senderPhotoUrl=sender_photo,
            system={"kind": r["systemKind"]} if r["systemKind"] else None,
            update=update,
            location={"lat": r["locLat"], "lng": r["locLng"], "label": r["locLabel"]} if rich and r["locLat"] is not None and r["locLng"] is not None else None,
            contact=contacts.get(r["id"]) if rich else None,
            senderShownAs=("real" if direct else shown_as_of(names_host, shown)) if r["kind"] == "text" or rich or deleted else None,
            senderProfile=None,
            quote=None if deleted or not r["quoteOf"] else quotes.get(r["quoteOf"]),
            editedAt=r["editedAt"],
            deleted=deleted,
            reactions=[] if deleted else reactions.get(r["id"], []),
            can=can_for(mine=r["mine"], kind=r["kind"], deleted=deleted, writable=writable, may_pin=may_pin),
            broadcast=broadcast_mark_for(broadcasts, r["id"]),
        )
        if r["id"] in spans:
            message["mentionSpans"] = spans[r["id"]]
        if r["id"] in span_map:
            message["personSpans"] = span_map[r["id"]]
        if r["id"] in announced:
            message["isAnnouncement"] = True
        if r["kind"] == "contact" and not deleted and message["contact"] is None:
            message["contact"] = MessageContact(playerId=None, providerId=None, name=r["body"], slug=None, username=None, viewHref=None)
        if (r["kind"] == "text" or rich) and r["senderUserId"] and message["senderShownAs"] == "real" and row_face_ok(direct, r, authorized_peers):
            message["senderProfile"] = targets.get(r["senderUserId"])
        if r["senderUserId"] and r["senderUserId"] in sender_kids:
            message["parentOf"] = sender_kids[r["senderUserId"]]
        out.append(message)
    return out


async def peer_kid_line(db: Db, actor: Actor, convo: MemberView, peer_user_id: str | None) -> str | None:
    if convo["kind"] == "direct":
        provider_id = convo["providerId"]
        coach_view = bool(provider_id) and actor["userId"] == convo["providerUserId"]
    elif convo["kind"] == "pair":
        provider_id = actor["providerId"]
        coach_view = provider_id is not None
    else:
        return None
    if not peer_user_id or peer_user_id == actor["userId"] or not coach_view or not provider_id or not await kids_visible(db, actor["userId"], peer_user_id):
        return None
    kids = await db.query(repo.PEER_KIDS, [peer_user_id, provider_id])
    today = str(clock.business_now().date())
    parts = []
    for k in kids:
        age = display_age(k, today)
        parts.append(f"{first_name(k['name'])} {age}" if age is not None else first_name(k["name"]))
    return " · ".join(parts) if parts else None


async def _view_peer(
    db: Db, actor: Actor, convo: MemberView, direct: bool, coach: bool
) -> tuple[Any, bool, ProfileTarget | None, BlockState | None, bool, list[ThreadPeerChild]]:
    other: Any = (
        await maybe_one(
            db,
            repo.OTHER_USER,
            [other_of(convo, actor["userId"]) if convo["kind"] == "pair" else (convo["directUserId"] if coach else convo["providerUserId"])],
        )
        if direct
        else None
    )
    peer_shown = bool(other and other["id"] != actor["userId"] and await maybe_one(db, repo.PEER_SQL, [actor["userId"], other["id"]]))
    peer_profile = (await profile_targets(db, actor["userId"], [{"userId": other["id"], "shownAs": "real"}])).get(other["id"]) if peer_shown else None
    blocks = await block_state(db, convo, actor["userId"]) if direct else None
    blocked = bool(blocks and (blocks["mine"] or blocks["theirs"]))
    kids = await peer_children(db, convo, actor["userId"], other["id"]) if other and other["id"] != actor["userId"] else []
    return other, peer_shown, peer_profile, blocks, blocked, kids


def _provider_of(convo: MemberView) -> str:
    assert convo["providerId"] is not None
    return convo["providerId"]


def _family_of(convo: MemberView) -> str:
    assert convo["directUserId"] is not None
    return convo["directUserId"]


async def _view_ahead(db: Db, actor: Actor, convo: MemberView, now: datetime) -> tuple[str | None, str | None, ViewerThreadIds]:
    next_session = await next_occurrence_session(db, convo["offeringId"], now) if convo["kind"] == "offering" and convo["offeringId"] else None
    next_day = await next_event_day(db, convo["eventId"], now) if convo["kind"] == "event" and convo["eventId"] else None
    viewer_ids = await viewer_thread_ids(
        db, actor["userId"], [next_session] if next_session else [], {convo["eventId"]: next_day} if next_day and convo["eventId"] else {}
    )
    return next_session, next_day, viewer_ids


async def _thread_name_line(db: Db, actor: Actor, convo: MemberView, direct: bool, other: Any, peer_shown: bool, blocked: bool) -> str | None:
    if not direct:
        return (await group_subtitles(db, [convo["id"]])).get(convo["id"])
    subtitle = await peer_kid_line(db, actor, convo, other["id"] if other else None)
    if subtitle and other and (peer_shown or blocked) and other["username"]:
        twin = (await reader_names(db, actor["userId"], [other["id"]])).get(other["id"])
        if twin and twin["showUsername"]:
            return f"@{other['username']} · {subtitle}"
    return subtitle


async def thread_view_of(db: Db, actor: Actor, convo: MemberView, at: datetime | None = None) -> ThreadView:
    conversation_id, direct = convo["id"], one_to_one(convo["kind"])
    group_block = None if direct or convo["kind"] == "adult_group" else await group_send_block(db, actor, convo)
    extra: Any = await maybe_one(db, repo.extra_sql(at), [conversation_id] if at is None else [conversation_id, at])
    coach = actor["userId"] == convo["providerUserId"]
    kids_ok = convo["kind"] == "direct" and coach and await kids_visible(db, actor["userId"], _family_of(convo))
    other, peer_shown, peer_profile, blocks, blocked, kids = await _view_peer(db, actor, convo, direct, coach)
    pair = await pair_state(db, actor["userId"], other["id"]) if direct and other and other["id"] != actor["userId"] else None
    refusal = await send_refusal(db, actor, convo, blocks)
    now = at if at is not None else clock.business_now()
    next_session, next_day, viewer_ids = await _view_ahead(db, actor, convo, now)
    if convo["kind"] == "pair":
        title = other["name"] if other else ""
    elif not direct:
        title = convo["title"]
    elif coach:
        title = extra["directName"] if extra["directName"] is not None else convo["title"]
    else:
        title = convo["coachName"] if convo["coachName"] is not None else ""
    peer: ThreadPeer | None = None
    if other and other["id"] != actor["userId"]:
        peer = ThreadPeer(userId=other["id"], label=other["name"], photoUrl=other["photoUrl"] if peer_shown else None, shownAs="real", profile=peer_profile)
        if kids:
            peer["children"] = kids
    view = ThreadView(
        id=convo["id"],
        kind=convo["kind"],
        title=title,
        username=other["username"] if peer_shown or blocked else None,
        subtitle=await _thread_name_line(db, actor, convo, direct, other, peer_shown, blocked),
        mode=convo["mode"],
        muted=convo["muted"],
        notifyTier=convo["notifyTier"],
        muteUntil=convo["muteUntil"],
        muteChoice=convo["muteChoice"],
        blocked=blocked,
        coach=coach,
        past=extra["past"],
        needsAction=await thread_needs_action(db, actor["userId"], convo["id"]),
        cantSend=refusal["message"] if refusal else None,
        cantSendReason=refusal["reason"] if refusal else None,
        follow={"following": pair["following"], "followedBy": pair["followedBy"], "connected": pair["connected"]} if pair else None,
        comingBooking=pair["comingBooking"] if pair else None,
        messagesLeft=pair["leftA"] if pair else None,
        replyPrivately={"providerId": convo["providerId"], "connected": True, "coach": convo["coachName"]}
        if group_block and group_block["reason"] == "announcement" and not await provider_start_refusal(db, actor, _provider_of(convo))
        else None,
        people=await family_players(db, _provider_of(convo), _family_of(convo), False) if kids_ok else [],
        bookThemIn=await book_them_in(db, convo) if coach and not blocked else None,
        pinned=(await maybe_one(db, repo.THREAD_PINNED, [convo["id"], actor["userId"]]) or {}).get("pinnedAt") is not None,
        canBlock=bool(blocks and (coach or not blocks["theirs"])),
        iBlocked=bool(blocks and blocks["mine"]),
        offeringId=convo["offeringId"],
        eventId=convo["eventId"],
        sessionId=convo["sessionId"],
        optionId=None,
        players=await thread_players(db, convo, now),
        nextOccurrenceSessionId=next_session or next_day,
        viewerBookingId=viewer_ids["bookingBySession"].get(next_session) if next_session else None,
        viewerRegistrationId=viewer_ids["regByEvent"].get(convo["eventId"]) if next_day and convo["eventId"] else None,
        dates=await dates_for_thread(db, actor["userId"], convo, now),
        pins=await pins_for_thread(db, actor, convo["id"]),
        canReportGroup=not direct and await group_report_access(db, actor, convo) == "ok",
        peer=peer,
    )
    if convo["kind"] == "adult_group" and actor["userId"] == convo["ownerUserId"]:
        view["admin"] = True
    if kids:
        view["parentOf"] = [{"playerId": k["id"], "name": k["name"]} for k in kids]
    if (
        direct
        and report_v3_enabled()
        and blocks
        and blocks["mine"]
        and other
        and other["id"] != actor["userId"]
        and await maybe_one(db, repo.PAIR_REPORT, [actor["userId"], other["id"]])
    ):
        view["pairBlocked"] = True
    return view


async def mark_thread_read(db: Db, actor: Actor, conversation_id: str) -> None:
    await require_reader(db, actor, conversation_id)
    await db.query(repo.MARK_READ, [conversation_id, actor["userId"]])


async def list_messages(db: Db, actor: Actor, conversation_id: str, page: PageRequest, at: datetime | None = None) -> ThreadMessages:
    convo = await require_reader(db, actor, conversation_id)
    rows = await db.query(repo.message_page_sql(page.place is not None), [conversation_id, actor["userId"], *(page.place or []), page.limit + 1])
    messages = await present_messages(db, actor, convo, message_rows(rows[: page.limit]))
    messages.reverse()
    oldest = rows[: page.limit][-1] if len(rows) > page.limit else None
    cursor = page.next_cursor([oldest["place"], oldest["id"]]) if oldest else None
    return {"thread": as_read(await thread_view_of(db, actor, convo, at), convo), "messages": messages, "nextCursor": cursor}


async def set_read_position(db: Db, actor: Actor, conversation_id: str, through_message_id: str | None) -> None:
    await require_reader(db, actor, conversation_id)
    if through_message_id is None:
        await db.query(repo.MARK_READ, [conversation_id, actor["userId"]])
        return
    if not await db.query(repo.MARK_READ_THROUGH, [conversation_id, actor["userId"], through_message_id]):
        raise fail.not_found("Message")


async def thread_locations(db: Db, actor: Actor, conversation_id: str, now: datetime | None = None) -> list[ThreadLocation]:
    seen = await load_convo(db, conversation_id)
    if not seen:
        raise fail.not_found("Conversation")
    if actor["userId"] == seen["providerUserId"]:
        theirs = seen["directUserId"]
        if theirs is None:
            row: Any = await maybe_one(
                db,
                repo.DIRECT_FALLBACK_MEMBER,
                [conversation_id, actor["userId"], seen["providerUserId"] or ""],
            )
            theirs = row["id"] if row else None
    else:
        theirs = seen["providerUserId"]
    if theirs and theirs != actor["userId"] and await either_blocked(db, actor["userId"], theirs):
        raise fail.forbidden(MESSAGE_COPY["pairBlocked"], {"reason": "blocked_pair"})
    convo = await require_member(db, actor, conversation_id)
    return await locations_for_thread(db, actor, convo, now if now is not None else clock.business_now())
