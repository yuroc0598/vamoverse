from typing import Any

from app.commands.adopt import adopt
from app.commands.registry import Context, command
from app.core import clock
from app.domains.availability.inputs import (
    AvailabilityAddInput,
    AvailabilityBlockInput,
    AvailabilityDaysInput,
    AvailabilityEditInput,
    AvailabilityGapInput,
    AvailabilityOpenInput,
    AvailabilityRemoveInput,
    AvailabilitySlotQuoteInput,
)
from app.domains.availability.schemas import AvailabilityAdd, AvailabilityBlock, AvailabilityEditBody, AvailabilityGap, AvailabilityRemoveBody
from app.domains.availability.service import derive, open, slot_quote, write


@command(
    "availability.open",
    access="public",
    mutates=False,
    summary="A coach or paid hitter’s open times for booking, day by day (hourly starts in their time zone, up to 42 days) with price, length and court, plus the next date with an open time. Each slot has a slotToken to pass to bookings.bookTime. Same neutral answer when nothing can be booked. forPlayerId is one of your juniors.",
)
async def availability_open(ctx: Context, data: AvailabilityOpenInput) -> Any:
    return await open.open_availability(ctx.db, ctx.actor, data.slug, data.role, data.from_, data.days, data.for_player_id, clock.business_now())


@command(
    "availability.slotQuote",
    access="public",
    mutates=False,
    summary="Payment options for one availability slot: accepted methods with quote, suggested method, prepaid credit balance, and whether the slot is still bookable.",
)
async def availability_slot_quote(ctx: Context, data: AvailabilitySlotQuoteInput) -> Any:
    return await slot_quote.slot_quote(ctx.db, ctx.actor, data.slot_token, clock.business_now())


@command(
    "availability.days",
    access="provider",
    mutates=False,
    summary="When you are available, day by day (YYYY-MM-DD, your time zone, up to 42 days): your weekly hours and one-time times minus everything already on your calendar, with the court each time uses and the revision to send back when you change it. Pass role when you offer both private lessons and paid hitting. Read-only.",
    chat_boundary="web-session-if-sent",
)
async def availability_days(ctx: Context, data: AvailabilityDaysInput) -> Any:
    return await derive.read_availability_snapshot(ctx.provider_id, data.from_, data.to, data.role, clock.business_now())


@command(
    "availability.add",
    access="provider",
    mutates=True,
    summary="Make one time available: once, or every week from that date. Times are UTC instants (Z); date is the provider-local day. Send the revision from availability.days. Returns the refreshed days.",
)
async def availability_add(ctx: Context, data: AvailabilityAddInput) -> Any:
    return await write.add_availability(ctx.provider_id, adopt(AvailabilityAdd, data))


@command(
    "availability.block",
    access="provider",
    mutates=True,
    summary="Block this time (Busy): once, or every week from that date, optionally until a date at least a week later, with a note only you see. Times are UTC instants (Z); date is the provider-local day. Send the revision from availability.days. Refuses a time that has passed and any overlap with a booking, other Busy or an Available block, and never clips or rewrites them. Returns the refreshed days (Busy shows no note).",
)
async def availability_block(ctx: Context, data: AvailabilityBlockInput) -> Any:
    return await write.block_availability(ctx.provider_id, adopt(AvailabilityBlock, data))


@command(
    "availability.edit",
    access="provider",
    mutates=True,
    summary="Change one Available time: just this date (scope once) or every week. visible is the exact UTC span you selected; next is the new span. Send the revision from availability.days. Returns the refreshed days.",
)
async def availability_edit(ctx: Context, data: AvailabilityEditInput) -> Any:
    return await write.edit_availability(ctx.provider_id, data.occurrence_ref, adopt(AvailabilityEditBody, data))


@command(
    "availability.setGap",
    access="provider",
    mutates=True,
    summary="Change only the time you keep between lessons (0, 15 or 30 minutes). Send the revision from availability.days; if your calendar changed since, nothing is saved and you get a conflict (stale_revision) carrying the current read. Choosing the value you already have changes nothing and keeps the revision. Weekly hours, availability, time off and everything else stay as they are. Returns the same read as availability.days (including gapMinutes and the new revision) for the days in range, or today when range is left out; role and range only shape that read.",
    chat_boundary="web-session",
)
async def availability_set_gap(ctx: Context, data: AvailabilityGapInput) -> Any:
    return await write.set_availability_gap(ctx.db, ctx.provider_id, adopt(AvailabilityGap, data))


@command(
    "availability.remove",
    access="provider",
    mutates=True,
    summary="Remove the selected part of an Available time: just this date (scope once) or every week. visible is the exact UTC span you selected. Send the revision from availability.days. Returns the refreshed days.",
)
async def availability_remove(ctx: Context, data: AvailabilityRemoveInput) -> Any:
    return await write.remove_availability(ctx.provider_id, data.occurrence_ref, adopt(AvailabilityRemoveBody, data))
