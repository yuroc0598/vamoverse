from __future__ import annotations

from app.commands.registry import Context, command
from app.domains.events.inputs import (
    CancelDayInput,
    CancelEventInput,
    CancelInviteInput,
    DayRef,
    EventId,
    InviteByPhoneInput,
    InviteToOptionInput,
    PostDayPlanInput,
    RegistrationRef,
)
from app.domains.events.schemas import CancelReason
from app.domains.events.service import event_invites as invites_svc
from app.domains.events.service import host_days as days_svc
from app.domains.events.service import host_events as events_svc
from app.domains.events.types import (
    CancelledDay,
    CancelledEvent,
    CancelPreview,
    DayPlanResult,
    EventInvite,
    EventPhoneInvite,
    InviteMessage,
    RegistrationReminder,
)


@command(
    "events.cancelDay",
    access="user",
    mutates=True,
    assistant=False,
    summary="Cancel one event day (organizer only): everyone signed up is told; card payers get that day’s share back, and pay-outside sign-ups owe that much less.",
)
async def cancel_day(ctx: Context, data: CancelDayInput) -> CancelledDay:
    return await days_svc.cancel_event_day(ctx.db, ctx.me, data.event_id, data.day_id, CancelReason(reason=data.reason))


@command(
    "events.remindRegistration",
    access="user",
    mutates=True,
    summary="Remind an unpaid signer to pay (organizer only): records a manual payment reminder and notifies the payer.",
)
async def remind_registration(ctx: Context, data: RegistrationRef) -> RegistrationReminder:
    return await invites_svc.remind_registration(ctx.db, ctx.me, data.registration_id)


@command(
    "events.remindInvite",
    access="provider",
    mutates=True,
    assistant=False,
    summary="Remind a pending camp invite (organizer only): re-notifies the family. Rate-limited like payment reminders.",
)
async def remind_invite(ctx: Context, data: RegistrationRef) -> InviteMessage:
    return await invites_svc.remind_event_invite(ctx.me, data.registration_id)


@command(
    "events.cancelInvite",
    access="provider",
    mutates=True,
    assistant=False,
    summary="Cancel a pending camp invite (organizer only): withdraws it and tells the family the invite is off.",
)
async def cancel_invite(ctx: Context, data: CancelInviteInput) -> InviteMessage:
    if data.invite_id and not data.registration_id:
        return await invites_svc.cancel_event_invite(ctx.me, data.invite_id)
    assert data.registration_id is not None
    return await invites_svc.cancel_registration_invite(ctx.me, data.registration_id)


@command(
    "events.inviteByPhone",
    access="provider",
    mutates=True,
    assistant=False,
    summary="Text a camp-option invite to a phone number (organizer only): a verified player on that number joins as an invited registration, otherwise they get a join text and convert on join. No seat is held until they join.",
)
async def invite_by_phone(ctx: Context, data: InviteByPhoneInput) -> EventPhoneInvite:
    return await invites_svc.invite_phone_to_event(ctx.db, ctx.me, data.event_id, data.option_id, data.phone, data.name)


@command(
    "events.inviteToOption",
    access="provider",
    mutates=True,
    assistant=False,
    summary="Invite a player to a camp option: holds a spot as an invited registration that the family signs up through the camp page.",
)
async def invite_to_option(ctx: Context, data: InviteToOptionInput) -> EventInvite:
    return await invites_svc.invite_to_event(ctx.me, data.event_id, data.option_id, data.player_id)


@command(
    "events.postDayPlan",
    access="user",
    mutates=True,
    assistant=False,
    summary="Post a camp day’s plan (skills plus an optional note): one update per day, the latest text wins and re-posts edit it in place.",
)
async def post_day_plan(ctx: Context, data: PostDayPlanInput) -> DayPlanResult:
    return await days_svc.post_day_plan(ctx.db, ctx.me, data.event_id, data.day_id, data.skills, data.note)


@command(
    "events.cancelDayPreview",
    access="user",
    mutates=False,
    summary="What cancelling one event day would do, before confirming: who is told, the card refund total and who to refund directly.",
)
async def cancel_day_preview(ctx: Context, data: DayRef) -> CancelPreview:
    return await days_svc.preview_cancel_event_day(ctx.db, ctx.me, data.event_id, data.day_id)


@command(
    "events.cancel",
    access="user",
    mutates=True,
    assistant=False,
    summary="Cancel the whole event (organizer only): everyone is told and card payments are refunded in full.",
)
async def cancel_event(ctx: Context, data: CancelEventInput) -> CancelledEvent:
    return await events_svc.cancel_event(ctx.db, ctx.me, data.event_id, CancelReason(reason=data.reason))


@command(
    "events.cancelPreview",
    access="user",
    mutates=False,
    summary="What cancelling the whole event would do, before confirming: who is told, the card refund total and who to refund directly.",
)
async def cancel_preview(ctx: Context, data: EventId) -> CancelPreview:
    return await events_svc.preview_cancel_event(ctx.db, ctx.me, data.event_id)
