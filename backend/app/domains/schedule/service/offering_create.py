from __future__ import annotations

from typing import TYPE_CHECKING, Any

from app.core.db import Db
from app.core.errors import AppError, fail
from app.core.text import fill
from app.domains.accounts.service.contact import normalize_phone
from app.domains.accounts.service.players import get_player
from app.domains.chat.service.threads import create_thread_rows_in_tx, settle_aliases
from app.domains.connections.service.connections import is_connected, require_connected_player
from app.domains.schedule.repo import commands as command_repo
from app.domains.schedule.service.offerings import create_offering
from app.domains.schedule.service.overlap import check_holidays, check_overlaps
from app.domains.schedule.service.phone_invites import hold_for_phone, invite_to_lessons, player_with_phone, refuse_own_number, text_invite
from app.domains.schedule.service.series_notice import names_of
from app.domains.students.service.blocks import either_blocked, is_blocked, require_can_reach
from app.shared.phone import format_phone
from app.shared.time_display import clock_range
from app.shared.wording import ERROR_REASONS, OFFERING_COPY, OFFERING_NOUNS, OVERLAP_COPY, PHONE_INVITE_COPY, TOLD_COPY

if TYPE_CHECKING:
    from app.domains.schedule.schemas import NewOffering
    from app.domains.schedule.types import CreatedExtra, CreatedOffering, CreatedResult, CreatedSessions, Invitee, Offering, OnlyFor


async def load_invitee(db: Db, provider_id: str, user_id: str, data: NewOffering) -> Invitee:
    player_id = data.for_player_id
    if player_id and data.for_phone:
        raise fail.bad_request("Pick one person: a player or a phone number.", {"reason": "for_one_person"})
    phone = normalize_phone(data.for_phone) if data.for_phone else None
    if phone and not data.for_name:
        raise fail.bad_request("Add their name for the text.", {"reason": "name_required", "field": "forName"})
    if phone:
        await refuse_own_number(db, user_id, phone)
    player = await get_player(db, player_id) if player_id else None
    if player_id and not player:
        raise fail.not_found("Student")
    if player and user_id in (player["userId"], player["guardianUserId"]):
        raise fail.forbidden(ERROR_REASONS["own_session"], {"reason": "own_session"})
    if player:
        if data.lesson_request_id:
            from app.domains.bookings.service.lesson_requests import require_open_request

            await require_open_request(db, data.lesson_request_id, provider_id, player["id"])
        else:
            await require_connected_player(db, provider_id, player["id"])
        await require_can_reach(db, provider_id, str(player["userId"] if player["userId"] is not None else player["guardianUserId"]))
    account = await player_with_phone(db, phone) if phone else None
    blocked = False
    if account:
        account_id = str(account["userId"])
        blocked = await is_blocked(db, provider_id, account_id) or await either_blocked(db, user_id, account_id)
    connected = bool(account and not blocked and await is_connected(db, user_id, str(account["userId"])))
    for_someone = bool(player or phone)
    if for_someone and ((data.slots_per_day or 1) > 1 or data.kind == "group"):
        raise fail.bad_request("Pick a student only for a private lesson or paid hitting.", {"reason": "student_kind"})
    return {
        "player": player,
        "phone": phone,
        "account": account,
        "blocked": blocked,
        "connected": connected,
        "one_time": not data.repeat_weekdays and data.slots_per_day == 1,
        "for_someone": for_someone,
    }


async def _check_first_window_midnight(t: Db, provider_id: str, session_id: str) -> None:
    from app.domains.bookings.service.request_offers import check_midnight
    from app.domains.coaches.service.profile import provider_time_zone

    [first] = await t.query(command_repo.FIRST_SESSION_WINDOW_SQL, [session_id])
    check_midnight(first["startsAt"], first["endsAt"], await provider_time_zone(t, provider_id))


async def _clash_message(t: Db, provider_id: str, clash: dict[str, Any]) -> str:
    from app.domains.coaches.service.profile import provider_time_zone

    title, starts, ends = clash.get("title"), clash.get("startsAt"), clash.get("endsAt")
    if not title or not starts or not ends:
        return "You’re busy then."
    zone = clash.get("timezone") or await provider_time_zone(t, provider_id)
    return fill(OVERLAP_COPY["clashBusy"], title=title, range=clock_range(starts, ends, zone))


async def _create_sessions(t: Db, provider_id: str, data: NewOffering, offering: Offering, invitee: Invitee) -> CreatedSessions:
    generated = [r["id"] for r in await t.query(command_repo.GENERATED_SQL, [offering["id"]])]
    holiday_skipped = await check_holidays(t, generated, {"holidays": data.holidays}) if data.repeat_weekdays else []
    kept = [sid for sid in generated if sid not in holiday_skipped]
    if data.lesson_request_id and kept:
        from app.domains.bookings.service.request_offers import validate_pick_time

        [first] = await t.query(command_repo.FIRST_SESSION_WINDOW_SQL, [kept[0]])
        await validate_pick_time(t, provider_id, first["startsAt"], first["endsAt"], data.allow_overlap)
    elif kept:
        await _check_first_window_midnight(t, provider_id, kept[0])
    try:
        skipped = await check_overlaps(
            t,
            provider_id,
            kept,
            {
                "allowOverlap": data.allow_overlap,
                "allowBookedOverlap": data.allow_overlap,
                "removeEmpty": data.remove_empty,
                "skipEventDays": data.skip_event_days,
                "events": True,
            },
        )
    except AppError as error:
        if (error.details or {}).get("reason") != "overlap_booked":
            raise
        clash = (error.details or {}).get("clash") or {}
        message = await _clash_message(t, provider_id, clash)
        raise fail.conflict(
            message,
            {
                "reason": "clash",
                "other": {"title": clash.get("title"), "startsAt": clash.get("startsAt"), "endsAt": clash.get("endsAt")},
            },
        ) from error
    ids = [sid for sid in kept if sid not in skipped]
    session_id = ids[0] if invitee["one_time"] and ids else None
    phone = invitee["phone"]
    if phone:
        held = await hold_for_phone(t, provider_id, offering["id"], phone, data.for_name or "", invitee["connected"])
        if held["fresh"] and invitee["connected"]:
            account = invitee["account"]
            assert account is not None
            name = data.for_name
            assert name is not None
            await invite_to_lessons(t, offering, {**account, "displayName": name}, ids, invitee["one_time"], data.allow_overlap)
        return {
            "sessionId": session_id,
            "booking": None,
            "booked": 0,
            "textInviteId": None if invitee["connected"] or invitee["blocked"] else held["inviteId"],
        }
    player = invitee["player"]
    if not player:
        return {"sessionId": session_id, "booking": None, "booked": 0, "textInviteId": None}
    placed = await invite_to_lessons(t, offering, player, ids, invitee["one_time"], data.allow_overlap)
    if data.lesson_request_id and placed:
        from app.domains.bookings.service.lesson_requests import link_invite

        await link_invite(t, data.lesson_request_id, placed["id"])
    elif placed:
        from app.domains.bookings.service.lesson_requests import answer_on_invite

        await answer_on_invite(t, provider_id, player["id"], placed["id"])
    return {
        "sessionId": session_id,
        "booking": placed,
        "booked": len(ids),
        "textInviteId": None,
    }


async def _answer_create(db: Db, data: NewOffering, created: CreatedResult[CreatedExtra], invitee: Invitee) -> CreatedOffering:
    session_id, booking, booked = created["extra"]["sessionId"], created["extra"]["booking"], created["extra"]["booked"]
    phone = invitee["phone"]
    player = invitee["player"]
    if phone:
        phone_text = format_phone(phone)
        return {
            "offering": created["offering"],
            "sessionsCreated": created["sessionsCreated"],
            "eventOverlaps": created["eventOverlaps"],
            "sessionId": session_id,
            "booking": booking,
            "booked": booked,
            "onlyFor": {
                "playerId": None,
                "name": data.for_name,
                "text": fill(PHONE_INVITE_COPY["onlyFor"], name=data.for_name or "", phone=phone_text or ""),
                "phoneText": phone_text,
                "bookerName": None,
            },
            "message": fill(PHONE_INVITE_COPY["published"], name=data.for_name or "", phone=phone_text or ""),
        }
    booker = None
    if player:
        by_id = player["userId"] if player["userId"] is not None else player["guardianUserId"]
        names = await names_of(db, {by_id: None} if by_id else {})
        booker = names[0] if names else player["displayName"]
    only_for: OnlyFor | None = (
        {
            "playerId": player["id"],
            "name": player["displayName"],
            "text": fill(OFFERING_COPY["onlyForStudent"], name=player["displayName"]),
            "phoneText": None,
            "bookerName": booker,
        }
        if player
        else None
    )
    noun = OFFERING_NOUNS[created["offering"]["kind"]]
    if not booker or not booked:
        message = TOLD_COPY["published"]
    elif booked == 1:
        message = fill(TOLD_COPY["publishedInvitedOne"], who=booker)
    else:
        message = fill(TOLD_COPY["publishedInvitedAll"], who=booker, n=booked, lessons=f"{noun}s")
    return {
        "offering": created["offering"],
        "sessionsCreated": created["sessionsCreated"],
        "eventOverlaps": created["eventOverlaps"],
        "sessionId": session_id,
        "booking": booking,
        "booked": booked,
        "onlyFor": only_for,
        "message": message,
    }


async def create_offering_flow(db: Db, provider_id: str, user_id: str, data: NewOffering) -> CreatedOffering:
    invitee = await load_invitee(db, provider_id, user_id, data)
    given = data.model_dump(
        by_alias=True, exclude={"for_player_id", "for_phone", "for_name", "lesson_request_id", "allow_overlap", "remove_empty", "skip_event_days", "holidays"}
    )
    if invitee["for_someone"]:
        player = invitee["player"]
        given = {
            **given,
            "visibility": "invite",
            "audience": "juniors" if player and player["guardianUserId"] else "adults",
            "levelSystem": None,
            "levelMin": None,
            "levelMax": None,
            "levelTiers": None,
        }

    async def _in_same_tx(t: Db, offering: Offering) -> CreatedExtra:
        done = await _create_sessions(t, provider_id, data, offering, invitee)
        thread_id = None
        if offering["kind"] in ("group", "semi_private") and not offering["repeatWeekdays"]:
            thread_id = await create_thread_rows_in_tx(
                t,
                {
                    "kind": "offering",
                    "providerId": provider_id,
                    "title": offering["title"],
                    "audience": offering["audience"],
                    "column": "offering_id",
                    "value": offering["id"],
                },
            )
        return {**done, "threadId": thread_id}

    created = await create_offering(db, provider_id, given, _in_same_tx)
    thread_id = created["extra"]["threadId"]
    if thread_id:
        await settle_aliases(thread_id)
    invite_id = created["extra"]["textInviteId"]
    if invite_id:
        account = invitee["account"]
        await text_invite(db, invite_id, account["userId"] if account else None)
    return await _answer_create(db, data, created, invitee)
