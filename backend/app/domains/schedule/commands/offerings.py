from __future__ import annotations

from typing import Any, Literal

from pydantic import model_validator

from app.commands.adopt import adopt
from app.commands.registry import Context, NoInput, command
from app.core.schemas import Opt
from app.domains.schedule.inputs import AddDateInput, ArchiveInput, OfferingId, OfferingMoveInput, refuse_non_dict
from app.domains.schedule.inputs import OfferingUpdateInput as UpdateInput
from app.domains.schedule.schemas import AddOfferingDate, MoveOffering, UpdateOffering
from app.domains.schedule.service.offering_write import (
    add_offering_date_flow,
    move_offering_flow,
    preview_move_offering,
    remove_empty_dates_flow,
    stop_offering_flow,
    update_offering_flow,
)
from app.domains.schedule.service.offerings import get_coach_offering, list_weekly_series
from app.domains.schedule.service.stop import stop_preview


class OfferingsUpdateInput(UpdateInput):
    allow_overlap: Opt[bool] = False
    remove_empty: Opt[bool] = False
    skip_event_days: Opt[bool] = False
    holidays: Literal["skip", "keep"] | None = None

    @model_validator(mode="before")
    @classmethod
    def _pair(cls, data: Any) -> Any:
        return refuse_non_dict(data)


@command(
    "offerings.update",
    access="provider",
    mutates=True,
    summary="Change a session series (title, price, capacity, level, court, days or time). Applies to future sessions.",
)
async def offerings_update(ctx: Context, data: OfferingsUpdateInput) -> Any:
    return await update_offering_flow(ctx.db, ctx.provider_id, data.offering_id, adopt(UpdateOffering, data))


@command(
    "offerings.stopPreview",
    access="provider",
    mutates=False,
    summary="Before stopping a series, see how many booked lessons it has and who would be told (for a three-way confirm: cancel them all and stop, stop and keep them, or back).",
)
async def offerings_stop_preview(ctx: Context, data: OfferingId) -> Any:
    return await stop_preview(ctx.db, ctx.provider_id, data.offering_id)


@command(
    "offerings.archive",
    access="provider",
    mutates=True,
    summary="Stop a session series. Future sessions without bookings are removed. With cancelBooked, booked lessons are cancelled too (full refunds, one message per family). Returns a message to show.",
)
async def offerings_archive(ctx: Context, data: ArchiveInput) -> Any:
    return await stop_offering_flow(ctx.db, ctx.provider_id, data.offering_id, data.cancel_booked or False)


@command(
    "offerings.list",
    access="provider",
    mutates=False,
    summary="List your active weekly series (for messaging everyone in one). One-time lessons are not included.",
)
async def offerings_list(ctx: Context, data: NoInput) -> Any:
    return await list_weekly_series(ctx.db, ctx.provider_id)


@command(
    "offerings.addDate",
    access="provider",
    mutates=True,
    summary="Put a skipped, removed or cancelled date of your series back on the schedule (the people in an invite series are invited to it).",
)
async def offerings_add_date(ctx: Context, data: AddDateInput) -> Any:
    return await add_offering_date_flow(ctx.db, ctx.provider_id, data.offering_id, adopt(AddOfferingDate, data))


@command(
    "offerings.removeEmptyDates",
    access="provider",
    mutates=True,
    summary="For a series only for invited people: take the future dates no one is booked for off your schedule (for example after they cancelled them).",
)
async def offerings_remove_empty_dates(ctx: Context, data: OfferingId) -> Any:
    return await remove_empty_dates_flow(ctx.db, ctx.provider_id, data.offering_id)


@command("offerings.get", access="provider", mutates=False, summary="Get one of your session series.")
async def offerings_get(ctx: Context, data: OfferingId) -> Any:
    return await get_coach_offering(ctx.db, ctx.provider_id, data.offering_id)


@command(
    "offerings.movePreview",
    access="provider",
    mutates=False,
    summary="Before changing the days or time of a lesson series that has bookings (e.g. Tue/Thu → Wed/Fri): who will be told, who paid by card, and any date that can’t move.",
)
async def offerings_move_preview(ctx: Context, data: OfferingMoveInput) -> Any:
    return await preview_move_offering(ctx.db, ctx.provider_id, data.offering_id, adopt(MoveOffering, data))


@command(
    "offerings.move",
    access="provider",
    mutates=True,
    summary="Change the days or time of a lesson series that has bookings. Booked lessons move to the new days; everyone booked is told and can cancel free until each lesson starts. No answer means they’re coming. Pass fromSessionId to move only that date and the dates after it.",
)
async def offerings_move(ctx: Context, data: OfferingMoveInput) -> Any:
    return await move_offering_flow(ctx.db, ctx.provider_id, data.offering_id, adopt(MoveOffering, data))
