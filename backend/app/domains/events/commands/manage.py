from __future__ import annotations

from app.commands.registry import Context, NoInput, command
from app.core import clock
from app.core.date_range import DateRange
from app.core.paging import PageRequest
from app.domains.bookings.types import MovingIn
from app.domains.events.inputs import (
    EventId,
    EventInput,
    EventUpdateInput,
    FindQuery,
    HostingQuery,
    HostInvite,
    HostRef,
    RespondHost,
    SetWaiverInput,
    ViewQuery,
)
from app.domains.events.schemas import EventChanges, NewEvent
from app.domains.events.service import cohosts as hosts_svc
from app.domains.events.service import host_days as days_svc
from app.domains.events.service import host_events as events_svc
from app.domains.events.service import public_events as public_svc
from app.domains.events.types import (
    DeclinedResult,
    DeletedResult,
    EventCard,
    EventDaySlot,
    EventDetail,
    EventHostView,
    HostingResult,
    LeftResult,
    NewEventDefaults,
    PublicEvent,
    RemovedResult,
    SavedWaiver,
    UpdatedEvent,
)


@command(
    "events.newDefaults",
    access="user",
    mutates=False,
    summary="What the New Event form needs: whether you can create one, which audiences and payment rules you can pick (with reasons), your courts, and your last waiver text.",
)
async def new_defaults(ctx: Context, data: NoInput) -> NewEventDefaults:
    _ = data
    return await events_svc.get_event_defaults(ctx.db, ctx.me)


@command(
    "events.create",
    access="provider",
    mutates=True,
    summary="Create a camp or a match (a draft until you publish it): days and times, price options (whole camp, per week, early bird) or match divisions (singles/doubles, gender, ages, level), capacity, deadline, refund rule, waiver.",
)
async def create_event(ctx: Context, data: EventInput) -> EventDetail:
    return await events_svc.create_event(ctx.db, ctx.provider_id, ctx.me, NewEvent.model_validate(data.plain()))


@command(
    "events.update",
    access="user",
    mutates=True,
    assistant=False,
    summary="Change an event (creator only): details, location, capacity, ages, level, deadline, refund rule, price options.",
)
async def update_event(ctx: Context, data: EventUpdateInput) -> UpdatedEvent:
    payload = data.plain()
    event_id = payload.pop("eventId")
    changes = EventChanges.model_validate(payload)
    return await events_svc.update_event(ctx.db, ctx.me, event_id, changes)


@command(
    "events.updatePreview",
    access="user",
    mutates=False,
    assistant=False,
    summary="Before saving an event change, see who on the waitlist would get a spot (for a confirm step).",
)
async def update_preview(ctx: Context, data: EventUpdateInput) -> MovingIn:
    payload = data.plain()
    event_id = payload.pop("eventId")
    changes = EventChanges.model_validate(payload)
    return await events_svc.preview_event_update(ctx.db, ctx.me, event_id, changes)


@command("events.publish", access="user", mutates=True, assistant=False, summary="Publish a draft event so people can find it and sign up (creator only).")
async def publish_event(ctx: Context, data: EventId) -> EventDetail:
    return await events_svc.publish_event(ctx.db, ctx.me, data.event_id)


@command("events.delete", access="user", mutates=True, assistant=False, summary="Delete an event that’s still a draft or has no sign-ups (creator only).")
async def delete_event(ctx: Context, data: EventId) -> DeletedResult:
    await events_svc.delete_event(ctx.db, ctx.me, data.event_id)
    return {"deleted": True}


@command(
    "events.inviteHost",
    access="user",
    mutates=True,
    assistant=False,
    summary="Invite a co-host by name, @username, or mobile number (creator only). If they have no account yet, the invite waits for them.",
)
async def invite_host(ctx: Context, data: HostInvite) -> EventHostView:
    return await hosts_svc.invite_host(ctx.db, ctx.me, data.event_id, data.email, data.phone, data.user_id)


@command("events.respondHost", access="user", mutates=True, assistant=False, summary="Accept or decline an invitation to co-host an event.")
async def respond_host(ctx: Context, data: RespondHost) -> EventDetail | DeclinedResult:
    detail = await hosts_svc.answer_host_invite(ctx.db, ctx.me, data.event_id, data.accept)
    return {"declined": True} if detail is None else detail


@command("events.removeHost", access="user", mutates=True, assistant=False, summary="Remove a co-host or cancel their invite (creator only).")
async def remove_host(ctx: Context, data: HostRef) -> RemovedResult:
    await hosts_svc.remove_host(ctx.db, ctx.me, data.event_id, data.host_id)
    return {"removed": True}


@command(
    "events.allowHost",
    access="user",
    mutates=True,
    assistant=False,
    summary="Allow a waiting co-host: grants access after they accepted your invite (creator only).",
)
async def allow_host(ctx: Context, data: HostRef) -> EventDetail:
    return await hosts_svc.allow_host(ctx.db, ctx.me, data.event_id, data.host_id)


@command(
    "events.denyHost",
    access="user",
    mutates=True,
    assistant=False,
    summary="Deny a waiting co-host: revokes their invite without granting anything (creator only).",
)
async def deny_host(ctx: Context, data: HostRef) -> DeclinedResult:
    await hosts_svc.deny_host(ctx.db, ctx.me, data.event_id, data.host_id)
    return {"declined": True}


@command("events.leave", access="user", mutates=True, assistant=False, summary="Stop co-hosting an event.")
async def leave_event(ctx: Context, data: EventId) -> LeftResult:
    await events_svc.leave_event(ctx.db, ctx.me, data.event_id)
    return {"left": True}


@command(
    "events.setWaiver",
    access="user",
    mutates=True,
    assistant=False,
    summary="Set the event’s waiver text (creator only). Each edit is a new version; earlier sign-ups keep the version they agreed to.",
)
async def set_waiver(ctx: Context, data: SetWaiverInput) -> SavedWaiver:
    return await events_svc.set_waiver(ctx.db, ctx.me, data.event_id, data.body)


@command(
    "events.get",
    access="user",
    mutates=False,
    summary="An event you host (or are invited to co-host): details, days, options with seats, hosts, waiver, sign-up counts, and what you can do.",
)
async def get_event(ctx: Context, data: EventId) -> EventDetail:
    return await events_svc.get_hosted_event(ctx.db, ctx.me, data.event_id)


@command(
    "events.hosting",
    access="user",
    mutates=False,
    summary="Camps and tournaments you host (upcoming, past or drafts), and invitations to co-host. Give kind (camp or match) to list only one kind.",
)
async def hosting(ctx: Context, data: HostingQuery) -> HostingResult:
    paged = await events_svc.list_hosted_events(ctx.db, ctx.me, data.scope, data.kind, PageRequest(limit=2**31 - 1, scope="events.hosting", place=None))
    return {"events": paged["items"], "invites": paged["invites"]}


@command(
    "events.schedule",
    access="user",
    mutates=False,
    summary="Event days in a date range that you host or are signed up for (yourself or your juniors), to show next to your sessions.",
)
async def schedule(ctx: Context, data: DateRange) -> list[EventDaySlot]:
    return (await days_svc.list_event_days(ctx.db, ctx.me, clock.iso(data.start), clock.iso(data.end), data.days, data.offset_days))["items"]


@command(
    "events.view",
    access="public",
    mutates=False,
    summary="An event’s public page: details, days, price options (or match divisions) with spots left, hosts, waiver, refund rule, and (signed in) who in your family can sign up. A partner code (from a doubles partner link) says who invited you.",
)
async def view_event(ctx: Context, data: ViewQuery) -> PublicEvent:
    return await public_svc.get_event(ctx.db, ctx.actor, data.event_id, data.partner)


@command(
    "find.events",
    access="public",
    mutates=False,
    summary="Find camps and matches open for sign-up (spots or a waitlist), soonest first, optionally by kind, area or keyword.",
)
async def find_events(ctx: Context, data: FindQuery) -> list[EventCard]:
    paged = await public_svc.list_events(ctx.db, data.kind, data.area, data.query, PageRequest(limit=2**31 - 1, scope="find.events", place=None))
    return paged["items"]
