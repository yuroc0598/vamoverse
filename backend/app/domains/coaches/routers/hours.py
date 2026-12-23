from typing import Annotated

from fastapi import APIRouter, Path, status

from app.api.deps import CoachId, Database
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.core.bodies import Complete
from app.domains.coaches.schemas import NewTimeOff, SetHours
from app.domains.coaches.service import hours
from app.domains.coaches.types import HoursState, TimeOff

router = APIRouter(prefix="/coach", tags=["coach"], route_class=ApiRoute)
TimeOffId = Annotated[str, Path(alias="timeOffId")]


@router.get("/hours", summary="Your weekly hours, your time zone, and the breather between sessions.")
async def get_hours(db: Database, coach: CoachId) -> HoursState:
    return await hours.get_hours(db, coach)


@router.put("/hours", summary="Send the whole week at once; it replaces what is there.")
async def set_hours(db: Database, coach: CoachId, week: SetHours) -> HoursState:
    return await hours.set_hours(db, coach, week)


@router.get("/time-off", summary="Your time off, breaks and holidays, soonest ending first.")
async def list_time_off(db: Database, coach: CoachId) -> Complete[TimeOff]:
    return {"items": await hours.list_time_off(db, coach)}


@router.post("/time-off", dependencies=[ONCE], status_code=status.HTTP_201_CREATED, summary="Block time off.")
async def add_time_off(db: Database, coach: CoachId, block: NewTimeOff) -> TimeOff:
    return await hours.add_time_off(db, coach, block)


@router.delete("/time-off/{timeOffId}", status_code=status.HTTP_204_NO_CONTENT, summary="Unblock time off.")
async def remove_time_off(coach: CoachId, time_off_id: TimeOffId) -> None:
    await hours.remove_time_off(coach, time_off_id)
