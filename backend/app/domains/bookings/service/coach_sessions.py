from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock, text
from app.core.db import Db, maybe_one, tx
from app.core.errors import AppError, fail
from app.domains.accounts.service.contact import normalize_phone
from app.domains.accounts.service.players import get_player
from app.domains.app_info.flags import report_v3_enabled
from app.domains.bookings.coach_schemas import CancelSession, EventEveryoneCame, SessionEveryoneCame
from app.domains.bookings.repo import cancelling as cancelling_repo
from app.domains.bookings.repo import commands as commands_repo
from app.domains.bookings.service import cancel_preview as preview_svc
from app.domains.bookings.service import cancelling as cancelling_svc
from app.domains.bookings.service import placing as placing_svc
from app.domains.bookings.service import roster as roster_svc
from app.domains.bookings.service.access import with_effects
from app.domains.bookings.service.attendance_preview import session_attendance_facts
from app.domains.calendar.service.attendance import mark_everyone_came
from app.domains.connections.service.connections import is_connected, require_connected_player
from app.domains.events.service.perms import require_perms
from app.domains.find.service.player_visibility import phone_invite_allowed
from app.domains.schedule.service.offerings import get_offering
from app.domains.schedule.service.phone_invites import hold_for_phone, invite_to_lessons, player_with_phone, refuse_own_number, text_invite
from app.domains.schedule.service.sessions import require_own_session
from app.domains.settlement.service.settlement import run_effects
from app.domains.students.service.blocks import (
    either_blocked,
    is_blocked,
    provider_user_id,
    require_can_reach,
    require_pair_bookable,
    require_report_pair_not_blocked,
)
from app.domains.students.service.students import is_client_of
from app.shared import format, time

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.bookings.coach_schemas import AddPlayer, InvitePlayer, PhoneInviteToSession
    from app.domains.bookings.types import (
        AddPlayersResult,
        AttendanceFacts,
        CancelDayResult,
        CancelledSession,
        CancelSessionOutcome,
        RosterEntry,
        SessionInvite,
        SessionPhoneInvite,
    )
    from app.domains.calendar.types import EveryoneCameAnswer


async def list_session_roster(db: Db, provider_id: str, session_id: str) -> list[RosterEntry]:
    await require_own_session(db, provider_id, session_id)
    return await roster_svc.list_roster(db, provider_id, session_id)


async def get_session_attendance(db: Db, provider_id: str, session_id: str) -> AttendanceFacts:
    return await session_attendance_facts(db, provider_id, session_id)


async def cancel_session(db: Db, provider_id: str, session_id: str, wish: CancelSession) -> CancelledSession:
    async def run(t: Db) -> CancelSessionOutcome:
        preview = await preview_svc.build_session_preview(t, provider_id, session_id)
        if wish.version is not None and wish.version != preview["version"]:
            raise fail.conflict("Something changed. Check the list again.", {"reason": "version_changed", "preview": preview})
        outcome = await cancelling_svc.cancel_session(
            t, provider_id, session_id, wish.reason, announce=True, why={"reasonKey": wish.reason_key, "note": wish.note, "require": True}
        )
        return {
            "result": {
                "cancelled": 1,
                "notified": outcome.get("notified"),
                "message": format.cancel_done_text(1, outcome.get("notified", 0)),
                "cardCents": preview["cardCents"],
                "coachCents": preview["coachCents"],
            },
            "effects": outcome.get("effects"),
        }

    return await with_effects(db, run)


async def cancel_lessons_on_day(db: Db, provider_id: str, date: str, wish: CancelSession | str | None) -> CancelDayResult:
    ask = CancelSession(reason=wish) if isinstance(wish, str) else (wish if wish is not None else CancelSession())
    if not ask.version:
        raise fail.bad_request("Show the preview first, then send its version.", {"reason": "version_missing"})
    tz_rows = await maybe_one(db, commands_repo.PROVIDER_TZ, [provider_id])
    tz = (tz_rows or {})["tz"]
    start = time.zoned_to_utc(date, "00:00", tz)
    end = time.zoned_to_utc(time.add_days(date, 1), "00:00", tz)
    rows = await db.query(commands_repo.DAY_SESSIONS, [provider_id, start, end, clock.business_now()])
    ids = [r["id"] for r in rows]
    [open_day] = await db.query(cancelling_repo.DAY_OPEN_BOOKINGS, [provider_id, start, end])
    if open_day["n"] > 0 and not ask.reason_key and not ask.reason:
        raise AppError(
            "invalid_input",
            "Choose a reason first.",
            {"reason": "reason_required", "field": "reasonKey", "fields": [{"path": "reasonKey", "message": "Choose a reason first."}]},
        )
    notified: int = 0
    preview = await preview_svc.build_day_preview(db, provider_id, date)
    if ask.version != preview["version"]:
        raise fail.conflict("Something changed. Check the list again.", {"reason": "version_changed", "preview": preview})
    for sid in ids:
        async with tx() as t:
            outcome = await cancelling_svc.cancel_session(
                t, provider_id, sid, ask.reason or "Rained out", announce=True, why={"reasonKey": ask.reason_key, "note": ask.note}
            )
        added: int = outcome["notified"]
        notified += added
        await run_effects(db, outcome["effects"])
    return {
        "cancelled": len(ids),
        "notified": notified,
        "message": format.cancel_done_text(len(ids), notified),
        "cardCents": preview["cardCents"],
        "coachCents": preview["coachCents"],
    }


async def add_player_to_session(db: Db, provider_id: str, session_id: str, wish: AddPlayer) -> AddPlayersResult:
    first = await require_own_session(db, provider_id, session_id)
    player = await get_player(db, wish.player_id)
    if not player or not await is_client_of(db, provider_id, wish.player_id):
        raise fail.not_found("Student")
    other_id = player.get("userId") or player.get("guardianUserId")
    assert isinstance(other_id, str)
    await require_can_reach(db, provider_id, other_id)
    return await placing_svc.add_player_to_sessions(db, first, player, other_id, session_id, wish.all_future, wish.version, wish.allow_over_limit)


async def invite_to_session(db: Db, provider_id: str, session_id: str, wish: InvitePlayer) -> SessionInvite:
    first = await require_own_session(db, provider_id, session_id)
    player = await get_player(db, wish.player_id)
    if not player or not await is_client_of(db, provider_id, wish.player_id):
        raise fail.not_found("Student")
    await require_connected_player(db, provider_id, player.get("id", ""))
    other_id = player.get("userId") or player.get("guardianUserId")
    assert isinstance(other_id, str)
    await require_report_pair_not_blocked(db, await provider_user_id(db, provider_id), other_id)
    await require_can_reach(db, provider_id, other_id)
    rows = await db.query(commands_repo.EXISTING_SEAT, [session_id, wish.player_id])
    if rows:
        seated = rows[0]
        if seated.get("status") == "invited":
            return {"bookingId": seated.get("id"), "status": "invited", "sessionId": session_id}
        if seated.get("status") != "requested":
            raise fail.conflict("They’re already on this session.", {"reason": "already_booked"})
    offering = await get_offering(db, first.get("offeringId", ""))
    if not offering:
        raise fail.not_found("Session")
    placed = None
    async with tx() as t:
        if rows and rows[0].get("status") == "requested":
            from app.domains.bookings.service.request_offers import supersede_class_request_on_invite

            await supersede_class_request_on_invite(t, session_id, wish.player_id)
        placed = await invite_to_lessons(t, offering, player, [session_id], True)
        if placed:
            if wish.lesson_request_id:
                from app.domains.bookings.service.lesson_requests import link_invite

                await link_invite(t, wish.lesson_request_id, placed.get("id"))
            else:
                from app.domains.bookings.service.lesson_requests import answer_on_invite

                await answer_on_invite(t, provider_id, wish.player_id, placed.get("id"))
    if not placed:
        raise fail.conflict("Couldn’t invite them to this session.", {"reason": "invite_failed"})
    return {"bookingId": placed.get("id"), "status": placed.get("status"), "sessionId": session_id}


async def invite_phone_to_session(db: Db, actor: Actor, provider_id: str, session_id: str, wish: PhoneInviteToSession) -> SessionPhoneInvite:
    first = await require_own_session(db, provider_id, session_id)
    phone = normalize_phone(wish.phone)
    if not phone:
        raise fail.bad_request("Enter a valid phone number.", {"reason": "invalid_phone"})
    await refuse_own_number(db, actor["userId"], phone)
    label = text.trim(wish.name or "") or phone
    offering = await get_offering(db, first.get("offeringId", ""))
    if not offering:
        raise fail.not_found("Session")
    if (first.get("seatsTaken") or 0) >= (first.get("capacity") or 0):
        raise fail.conflict("This session is full. Raise its capacity first.")
    account = await player_with_phone(db, phone)
    account_user_id = (account or {}).get("userId")
    blocked = (
        (await is_blocked(db, provider_id, account_user_id or "")) or (await either_blocked(db, actor["userId"], account_user_id or ""))
        if account and account_user_id
        else False
    )
    if account_user_id and not await phone_invite_allowed(db, actor["userId"], provider_id, account_user_id):
        raise fail.forbidden("They can’t be reached by phone invites.", {"reason": "not_visible"})
    if account_user_id and report_v3_enabled():
        await require_pair_bookable(db, actor["userId"], account_user_id, (account or {}).get("displayName", ""))
    connected = account_user_id and not blocked and await is_connected(db, actor["userId"], account_user_id)
    async with tx() as t:
        outcome = await hold_for_phone(t, provider_id, offering.get("id", ""), phone, label, bool(connected), session_id)
        if outcome.get("fresh") and connected and account:
            await invite_to_lessons(t, offering, {**account, "displayName": label}, [session_id], True)
        invite_id = outcome.get("inviteId")
    assert isinstance(invite_id, str)
    if not connected:
        await text_invite(db, invite_id, account_user_id)
    return {"inviteId": invite_id, "seriesScoped": False}


async def mark_session_everyone_came(db: Db, actor: Actor, session_id: str, wish: SessionEveryoneCame | None = None) -> EveryoneCameAnswer:
    absent = wish.absent_player_ids if wish else None
    version = wish.version if wish else None
    past_page = wish.past_page if wish else False
    return await mark_everyone_came(db, actor, session_id, None, None, absent, version, past_page)


async def mark_event_everyone_came(db: Db, actor: Actor, event_id: str, day_id: str, wish: EventEveryoneCame | None = None) -> EveryoneCameAnswer:
    event = (await require_perms(db, actor, event_id, "canAttendance"))["event"]
    absent = wish.absent_player_ids if wish else None
    version = wish.version if wish else None
    past_page = wish.past_page if wish else False
    return await mark_everyone_came(db, actor, None, event, day_id, absent, version, past_page)
