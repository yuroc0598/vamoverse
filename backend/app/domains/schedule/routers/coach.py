from typing import Annotated

from fastapi import APIRouter, Path, Query

from app.api.deps import FRESH_SPOTS, CoachId, CurrentUser, Database
from app.api.once import ONCE
from app.api.paging import PageOf
from app.api.route import ONLY_READS, ApiRoute
from app.core.bodies import Complete, Page, PastPage
from app.core.fields import Day
from app.domains.bookings.types import MovingIn
from app.domains.schedule.schemas import (
    AddOfferingDate,
    ArchiveOffering,
    CancelDay,
    MoveOffering,
    MoveSession,
    NewOffering,
    SessionScope,
    UpdateOffering,
    UpdateSession,
)
from app.domains.schedule.service import day_cancel, offering_create, offering_write, offerings, session_edit, sessions
from app.domains.schedule.service.sessions import managed_session
from app.domains.schedule.service.stop import stop_preview
from app.domains.schedule.types import (
    AddedOfferingDate,
    AppliedSessionChange,
    ArchivedOffering,
    CoachOffering,
    CreatedOffering,
    DayCancelDone,
    DayCancelPreview,
    ManagedSession,
    MovedOffering,
    MovePreview,
    OfferedSession,
    RemovedEmptyDates,
    SeriesListItem,
    SeriesRemoved,
    SessionView,
    StopPreview,
    UpdatedOffering,
)

router = APIRouter(prefix="/coach", tags=["schedule"], route_class=ApiRoute)
OfferingId = Annotated[str, Path(alias="offeringId")]
SessionId = Annotated[str, Path(alias="sessionId")]
DayDate = Annotated[Day, Path(alias="date")]


@router.get("/weekly-series", summary="Your weekly lesson series, all at once.")
async def list_weekly_series(db: Database, coach: CoachId) -> Complete[SeriesListItem]:
    return {"items": await offerings.list_weekly_series(db, coach)}


@router.get("/offerings/{offeringId}", dependencies=[FRESH_SPOTS], summary="One of your lesson series, with its upcoming lessons.")
async def get_offering(db: Database, coach: CoachId, offering_id: OfferingId) -> CoachOffering:
    return await offerings.get_coach_offering(db, coach, offering_id)


@router.get("/sessions", summary="Your lessons over the next two weeks, or any range you ask for.")
async def list_coach_sessions(
    db: Database,
    coach: CoachId,
    from_: Annotated[Day | None, Query(alias="from", description="The first day, like 2026-12-31, in your coaching time zone.")] = None,
    to: Annotated[Day | None, Query(alias="to", description="The last day, like 2026-12-31, in your coaching time zone.")] = None,
    days: int = 14,
    offset_days: Annotated[int, Query(alias="offsetDays")] = 0,
) -> Complete[SessionView]:
    return {"items": await sessions.list_coach_sessions(db, coach, from_, to, days, offset_days)}


@router.get("/offered-sessions", summary="The lessons you offer, upcoming or past, with what each has earned. Past takes from/to and names its months.")
async def list_offered_sessions(
    db: Database,
    coach: CoachId,
    page: PageOf,
    scope: SessionScope = "upcoming",
    from_: Annotated[Day | None, Query(alias="from", description="Past only: the first day, like 2026-12-31.")] = None,
    to: Annotated[Day | None, Query(alias="to", description="Past only: the last day, like 2026-12-31.")] = None,
) -> Page[OfferedSession] | PastPage[OfferedSession]:
    rows = await sessions.offered_sessions(db, coach, scope, from_, to)
    if scope != "past":
        return page.of(rows, lambda row: row["id"])
    return {**page.of(rows, lambda row: row["id"]), "months": await sessions.offered_past_months(db, coach)}


@router.get("/sessions/{sessionId}", dependencies=[FRESH_SPOTS], summary="One of your lessons, with what you can still do with it.")
async def get_coach_session(db: Database, coach: CoachId, session_id: SessionId) -> ManagedSession:
    return await managed_session(db, coach, session_id)


@router.patch("/sessions/{sessionId}", summary="Change one lesson. What you leave out stays as it is.")
async def update_session(db: Database, coach: CoachId, session_id: SessionId, changes: UpdateSession) -> AppliedSessionChange:
    return await session_edit.update_session_flow(coach, session_id, changes)


@router.post("/sessions/{sessionId}/update-preview", openapi_extra=ONLY_READS, summary="See who would be told before you save a lesson change.")
async def preview_session_update(db: Database, coach: CoachId, session_id: SessionId, changes: UpdateSession) -> MovingIn:
    return await session_edit.preview_session_update(db, coach, session_id, changes)


@router.post("/sessions/{sessionId}/move", dependencies=[ONCE], summary="Move one lesson to a new date, time, length or court.")
async def move_session(db: Database, coach: CoachId, session_id: SessionId, changes: MoveSession) -> AppliedSessionChange:
    return await session_edit.update_session_flow(coach, session_id, changes, allow_move=True)


@router.post("/sessions/{sessionId}/move-preview", openapi_extra=ONLY_READS, summary="See who is booked before you move one lesson.")
async def preview_move_session(db: Database, coach: CoachId, session_id: SessionId, changes: MoveSession) -> MovePreview:
    return await session_edit.preview_session_move(db, coach, session_id, changes)


@router.post("/sessions/{sessionId}/remove-series", dependencies=[ONCE], summary="Remove every future week of an open repeating block.")
async def remove_session_series(db: Database, coach: CoachId, session_id: SessionId) -> SeriesRemoved:
    return await session_edit.remove_series(db, coach, session_id)


@router.post("/offerings", dependencies=[ONCE], status_code=201, summary="Offer a group lesson, private lesson, or paid hitting time.")
async def create_offering(db: Database, coach: CoachId, me: CurrentUser, data: NewOffering) -> CreatedOffering:
    return await offering_create.create_offering_flow(db, coach, me["userId"], data)


@router.patch("/offerings/{offeringId}", summary="Change a lesson series. What you leave out stays as it is.")
async def update_offering(db: Database, coach: CoachId, offering_id: OfferingId, changes: UpdateOffering) -> UpdatedOffering:
    return await offering_write.update_offering_flow(db, coach, offering_id, changes)


@router.post("/offerings/{offeringId}/move", dependencies=[ONCE], summary="Move a lesson series to new days or a new time.")
async def move_offering(db: Database, coach: CoachId, offering_id: OfferingId, changes: MoveOffering) -> MovedOffering:
    return await offering_write.move_offering_flow(db, coach, offering_id, changes)


@router.post("/offerings/{offeringId}/move-preview", openapi_extra=ONLY_READS, summary="See who would be told before you move a lesson series.")
async def preview_move_offering(db: Database, coach: CoachId, offering_id: OfferingId, changes: MoveOffering) -> MovePreview:
    return await offering_write.preview_move_offering(db, coach, offering_id, changes)


@router.post("/offerings/{offeringId}/stop", dependencies=[ONCE], summary="Stop a lesson series. Booked lessons are cancelled or kept.")
async def stop_offering(db: Database, coach: CoachId, offering_id: OfferingId, data: ArchiveOffering) -> ArchivedOffering:
    return await offering_write.stop_offering_flow(db, coach, offering_id, data.cancel_booked)


@router.get("/offerings/{offeringId}/stop-preview", summary="See who would be told and refunded before you stop a lesson series.")
async def preview_stop_offering(db: Database, coach: CoachId, offering_id: OfferingId) -> StopPreview:
    return await stop_preview(db, coach, offering_id)


@router.post("/offerings/{offeringId}/dates", dependencies=[ONCE], summary="Add one more date to a lesson series.")
async def add_offering_date(db: Database, coach: CoachId, offering_id: OfferingId, changes: AddOfferingDate) -> AddedOfferingDate:
    return await offering_write.add_offering_date_flow(db, coach, offering_id, changes)


@router.post("/offerings/{offeringId}/remove-empty-dates", dependencies=[ONCE], summary="Drop the empty invite-only dates of a lesson series.")
async def remove_empty_dates(db: Database, coach: CoachId, offering_id: OfferingId) -> RemovedEmptyDates:
    return await offering_write.remove_empty_dates_flow(db, coach, offering_id)


@router.get("/days/{date}/cancel-preview", dependencies=[FRESH_SPOTS], summary="See what cancelling a whole day would cancel, tell and refund.")
async def preview_cancel_day(db: Database, coach: CoachId, me: CurrentUser, date: DayDate) -> DayCancelPreview:
    return await day_cancel.preview_day_cancel(coach, me["userId"], date)


@router.post(
    "/days/{date}/cancel", dependencies=[ONCE], summary="Cancel everything you have on a day, all at once. Show the preview first and send its version."
)
async def cancel_day(db: Database, coach: CoachId, me: CurrentUser, date: DayDate, data: CancelDay) -> DayCancelDone:
    return await day_cancel.cancel_provider_day(
        db, coach, me["userId"], date, data.reason, {"reasonKey": data.reason_key, "note": data.note, "version": data.version}
    )
