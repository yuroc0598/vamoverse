from typing import Annotated

from fastapi import APIRouter, Path

from app.api.deps import CoachId, CurrentUser, Database, LinkToken, tracks
from app.api.route import ApiRoute
from app.core.db import tx
from app.core.errors import fail
from app.domains.bookings.service.queries import booking_access
from app.domains.bookings.service.records import require_booking
from app.domains.events.service.perms import require_role
from app.domains.progress.schemas import LessonSkills, LessonTier, Skill
from app.domains.progress.service.progress import read_progress, set_booking_tags, set_level, set_offering_focus, set_session_focus
from app.domains.progress.service.progress import set_day_plan as write_plan
from app.domains.progress.types import EditableFocus, FocusView, OfferingFocus, Progress, SavedDayPlan

router = APIRouter(tags=["progress"], route_class=ApiRoute)
FOCUS_SET = tracks("focus.set", keep=["skills"])
SessionId = Annotated[str, Path(alias="sessionId")]
OfferingId = Annotated[str, Path(alias="offeringId")]
EventId = Annotated[str, Path(alias="eventId")]
DayId = Annotated[str, Path(alias="dayId")]
BookingId = Annotated[str, Path(alias="bookingId")]
PlayerId = Annotated[str, Path(alias="playerId")]
SkillName = Annotated[Skill, Path(alias="skill")]


@router.put("/coach/sessions/{sessionId}/skills", dependencies=[FOCUS_SET], summary="Set what one of your lessons works on.")
async def set_session_skills(actor: CurrentUser, coach: CoachId, session_id: SessionId, focus: LessonSkills) -> FocusView:
    async with tx() as t:
        return await set_session_focus(t, coach, actor["userId"], session_id, focus.skills)


@router.put("/coach/offerings/{offeringId}/skills", dependencies=[FOCUS_SET], summary="Set a series' usual focus.")
async def set_offering_skills(actor: CurrentUser, coach: CoachId, offering_id: OfferingId, focus: LessonSkills) -> OfferingFocus:
    async with tx() as t:
        return await set_offering_focus(t, coach, actor["userId"], offering_id, focus.skills)


@router.put("/host/events/{eventId}/days/{dayId}/plan", dependencies=[FOCUS_SET], summary="Set what one camp day works on. Only the camp's creator can.")
async def set_day_plan(actor: CurrentUser, event_id: EventId, day_id: DayId, plan: LessonSkills) -> SavedDayPlan:
    async with tx() as t:
        event = (await require_role(t, actor, event_id, "creator"))["event"]
        return await write_plan(t, event, day_id, plan.skills)


@router.put(
    "/bookings/{bookingId}/skills", dependencies=[tracks("lesson.skills_tagged", keep=["skills"])], summary="Say what you worked on in a lesson you booked."
)
async def set_booking_skills(actor: CurrentUser, booking_id: BookingId, focus: LessonSkills, token: LinkToken = None) -> EditableFocus:
    async with tx() as t:
        booking = await require_booking(t, booking_id)
        if await booking_access(t, actor, booking, token) != "owner":
            raise fail.forbidden("Only the player’s side can say what they worked on.", {"reason": "player_only"})
        return await set_booking_tags(t, actor["userId"], booking, focus.skills)


@router.get("/players/{playerId}/progress", summary="A player's progress: levels, who set them, and lesson counts.")
async def get_progress(db: Database, actor: CurrentUser, player_id: PlayerId) -> Progress:
    return await read_progress(db, actor, player_id)


@router.put(
    "/coach/players/{playerId}/progress/{skill}",
    dependencies=[tracks("progress.level_set", keep=["skill", "tier"])],
    summary="Set a player's level on one skill, from 1 to 5.",
)
async def set_progress_level(coach: CoachId, player_id: PlayerId, skill: SkillName, tier: LessonTier) -> Progress:
    async with tx() as t:
        return await set_level(t, coach, player_id, skill, tier.tier)
