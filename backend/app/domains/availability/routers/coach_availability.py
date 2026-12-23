from typing import Annotated

from fastapi import APIRouter, Path, Query, status

from app.api.deps import SAME_PAGE, SAME_PAGE_IF_SENT, CoachId, Database
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.core.fields import Day
from app.domains.availability.schemas import AvailabilityAdd, AvailabilityBlock, AvailabilityEditBody, AvailabilityGap, AvailabilityRemoveBody, Role
from app.domains.availability.service import derive, write
from app.domains.availability.service import write_block as blocks
from app.domains.availability.service import write_edit as edits
from app.domains.availability.service.refusals import invalid_input
from app.domains.availability.types import AvailabilityRead, AvailabilityWrite, GapRead

router = APIRouter(route_class=ApiRoute, tags=["availability"])
OccurrenceRef = Annotated[
    str, Path(alias="occurrenceRef", min_length=3, max_length=200, description="The time's reference from your availability read, shaped like rule@day.")
]
FromDay = Annotated[Day, Query(alias="from", description="The first day, like 2026-12-31.")]
ToDay = Annotated[Day, Query(alias="to", description="The last day, like 2026-12-31.")]
RoleQuery = Annotated[Role | None, Query(alias="role", description="Private lessons or paid hitting. Leave it out for both.")]


@router.get("/coach/availability", dependencies=[SAME_PAGE_IF_SENT], summary="Your availability, day by day, with the revision to send back.")
async def list_availability(
    coach: CoachId,
    from_: FromDay,
    to: ToDay,
    role: RoleQuery = None,
) -> AvailabilityRead:
    return await invalid_input(derive.read_availability_snapshot(coach, from_, to, role))


@router.post("/coach/availability", dependencies=[ONCE], status_code=status.HTTP_201_CREATED, summary="Make one time available.")
async def add_availability(coach: CoachId, wish: AvailabilityAdd) -> AvailabilityWrite:
    return await invalid_input(write.add_availability(coach, wish))


@router.post("/coach/availability-blocks", dependencies=[ONCE], status_code=status.HTTP_201_CREATED, summary="Block a time as Busy.")
async def block_time(coach: CoachId, wish: AvailabilityBlock) -> AvailabilityWrite:
    return await invalid_input(blocks.block_availability(coach, wish))


@router.patch("/coach/availability/{occurrenceRef}", summary="Change one Available time.")
async def edit_availability(coach: CoachId, occurrence_ref: OccurrenceRef, changes: AvailabilityEditBody) -> AvailabilityWrite:
    return await invalid_input(edits.edit_availability(coach, occurrence_ref, changes))


@router.post("/coach/availability/{occurrenceRef}/remove", dependencies=[ONCE], summary="Remove part of an Available time.")
async def remove_availability(coach: CoachId, occurrence_ref: OccurrenceRef, wish: AvailabilityRemoveBody) -> AvailabilityWrite:
    return await invalid_input(edits.remove_availability(coach, occurrence_ref, wish))


@router.put("/coach/lesson-gap", dependencies=[SAME_PAGE], summary="Change only the time you keep between lessons.")
async def set_lesson_gap(db: Database, coach: CoachId, wish: AvailabilityGap) -> GapRead:
    return await invalid_input(write.set_availability_gap(db, coach, wish))
