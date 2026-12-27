from __future__ import annotations

from typing import TYPE_CHECKING, Any, cast

from app.core import clock
from app.core.db import Db, dry_run, maybe_one, tx
from app.core.errors import fail
from app.core.text import fill
from app.domains.bookings.service.allocation import promote_waitlist
from app.domains.bookings.service.records import lock_session
from app.domains.chat.service import class_mode as chat_mode
from app.domains.schedule.repo import commands as command_repo
from app.domains.schedule.service.move_preview import booked_in, change_text, move_preview
from app.domains.schedule.service.offering_edit import add_date_back, apply_offering_update, update_offering
from app.domains.schedule.service.offerings import fill_count, require_own_offering
from app.domains.schedule.service.series_status import empty_invite_dates
from app.domains.schedule.service.stop import archive_offering
from app.domains.settlement.service.settlement import run_effects
from app.shared import format as fmt
from app.shared import time as ttime
from app.shared.wording import SERIES_GAP_COPY, SERIES_STATUS_COPY, TOLD_COPY

if TYPE_CHECKING:
    from app.domains.schedule.schemas import AddOfferingDate, MoveOffering, UpdateOffering
    from app.domains.schedule.types import AddedOfferingDate, ArchivedOffering, MovedOffering, MovePreview, OverlapChoice, RemovedEmptyDates, UpdatedOffering


def saved_message(told: list[str], time_changed: bool) -> str:
    if not told:
        return TOLD_COPY["saved"]
    who = fmt.told_who(told)
    template = TOLD_COPY["savedToldTime"] if time_changed else TOLD_COPY["savedTold"]
    return fill(template, who=who["who"], was=who["was"])


def choice_of(changes: UpdateOffering) -> OverlapChoice:
    return {
        "allowOverlap": changes.allow_overlap,
        "removeEmpty": changes.remove_empty,
        "skipEventDays": changes.skip_event_days,
        "holidays": changes.holidays,
    }


async def from_start_of(t: Db, offering_id: str, from_session_id: str | None) -> Any:
    if not from_session_id:
        return None
    row = await maybe_one(t, command_repo.MOVE_FROM_SQL, [from_session_id, offering_id])
    if not row:
        raise fail.not_found("Session")
    return clock.from_ms(max(clock.ms(row["startsAt"]), clock.ms(clock.business_now())))


async def first_start_of(t: Db, offering_id: str) -> Any:
    return await maybe_one(t, command_repo.MOVE_FIRST_SQL, [offering_id, clock.business_now()])


async def update_offering_flow(db: Db, provider_id: str, offering_id: str, changes: UpdateOffering) -> UpdatedOffering:
    result = await update_offering(db, provider_id, offering_id, changes, choice_of(changes))
    if "chat" in changes.model_fields_set or "archive_after_weeks" in changes.model_fields_set:
        await chat_mode.apply_offering_chat(db, provider_id, offering_id, changes)
    await run_effects(db, result["effects"])
    if "capacity" in changes.model_fields_set:
        waiting = await db.query(command_repo.WAITING_SQL, [offering_id, clock.business_now()])
        for w in waiting:
            async with tx() as t:
                await promote_waitlist(t, await lock_session(t, w["id"]))
    return {
        "offering": result["offering"],
        "keptWithBookings": result["keptWithBookings"],
        "notice": result["notice"],
        "eventOverlaps": result["eventOverlaps"],
        "message": saved_message(result["told"], result["timeChanged"]),
    }


async def move_offering_flow(db: Db, provider_id: str, offering_id: str, changes: MoveOffering) -> MovedOffering:
    given = changes.model_fields_set
    choice = cast("OverlapChoice", {**choice_of(changes), "allowBookedOverlap": changes.allow_overlap})
    from_start = await from_start_of(db, offering_id, changes.from_session_id if "from_session_id" in given else None)
    result = await update_offering(db, provider_id, offering_id, changes, choice, allow_move=True, from_start=from_start)
    await run_effects(db, result["effects"])
    return {
        "offering": result["offering"],
        "keptWithBookings": result["keptWithBookings"],
        "notice": result["notice"],
        "eventOverlaps": result["eventOverlaps"],
        "timeChanged": result["timeChanged"],
        "message": saved_message(result["told"], result["timeChanged"]),
    }


async def preview_move_offering(db: Db, provider_id: str, offering_id: str, changes: MoveOffering) -> MovePreview:
    await require_own_offering(db, provider_id, offering_id)
    choice = cast("OverlapChoice", {**choice_of(changes), "allowBookedOverlap": changes.allow_overlap})
    given = changes.model_fields_set

    async def _run(t: Db) -> MovePreview:
        from_start = await from_start_of(t, offering_id, changes.from_session_id if "from_session_id" in given else None)
        session_ids = [
            r["id"]
            for r in await t.query(
                command_repo.move_ids_sql(from_start is not None),
                [offering_id, clock.business_now(), from_start] if from_start is not None else [offering_id, clock.business_now()],
            )
        ]
        booked = await booked_in(t, session_ids)
        before = await first_start_of(t, offering_id)
        await apply_offering_update(t, provider_id, offering_id, changes, choice, allow_move=True, from_start=from_start)
        same = await maybe_one(t, command_repo.MOVE_SAME_SQL, [before["id"]]) if before else None
        after = same or await first_start_of(t, offering_id)
        cancelled = [r["id"] for r in await t.query(command_repo.CANCELLED_IDS_SQL, [session_ids])]
        changed = before and after and clock.ms(before["startsAt"]) != clock.ms(after["startsAt"])
        return move_preview(booked, cancelled, change_text(before["startsAt"], after["startsAt"], after["timezone"]) if changed else None)

    return await dry_run(_run)


async def stop_offering_flow(db: Db, provider_id: str, offering_id: str, cancel_booked: bool) -> ArchivedOffering:
    result = await archive_offering(db, provider_id, offering_id, cancel_booked)
    await run_effects(db, result["effects"])
    return {"keptWithBookings": result["keptWithBookings"], "cancelledCount": result["cancelledCount"], "message": result["message"], "goTo": "lessons"}


async def add_offering_date_flow(db: Db, provider_id: str, offering_id: str, changes: AddOfferingDate) -> AddedOfferingDate:
    created = await add_date_back(db, provider_id, offering_id, changes.date, {"allowOverlap": changes.allow_overlap, "removeEmpty": changes.remove_empty})
    return {
        "sessionId": created["sessionId"],
        "message": fill(
            SERIES_GAP_COPY["added"],
            date=ttime.format_date_time(ttime.zoned_to_utc(changes.date, "12:00", "UTC"), "UTC", {"hour": None, "minute": None}),
        ),
    }


async def remove_empty_dates_flow(db: Db, provider_id: str, offering_id: str) -> RemovedEmptyDates:
    await require_own_offering(db, provider_id, offering_id)
    ids = await empty_invite_dates(db, offering_id)
    if ids:
        await db.query(command_repo.CANCEL_SERIES_SQL, [ids])
    return {"removed": len(ids), "message": fill_count(SERIES_STATUS_COPY["removedEmpty"], len(ids))}
