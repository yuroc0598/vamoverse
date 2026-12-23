from typing import Annotated

from fastapi import APIRouter, Path

from app.api.deps import CoachId, CurrentUser, Database
from app.api.paging import PageOf
from app.api.route import ApiRoute
from app.core.bodies import Page
from app.domains.progress.schemas import LessonNote, LessonSkills, LessonTier, Skill
from app.domains.progress.service import lessons
from app.domains.progress.types import HistoryRow, LessonView, Viewer

router = APIRouter(tags=["progress"], route_class=ApiRoute)
PlayerId = Annotated[str, Path(alias="playerId")]
SessionId = Annotated[str, Path(alias="sessionId")]
SkillName = Annotated[Skill, Path(alias="skill")]


def _viewer(actor: CurrentUser, coach: str) -> Viewer:
    return {"userId": actor["userId"], "providerId": coach}


@router.get("/players/{playerId}/lessons", summary="One player's completed lessons, newest first.")
async def list_lessons(db: Database, actor: CurrentUser, player_id: PlayerId, page: PageOf) -> Page[HistoryRow]:
    viewer: Viewer = {"userId": actor["userId"], "providerId": actor["providerId"]}
    return page.of(await lessons.learner_lesson_history(db, viewer, player_id), lambda row: row["sessionId"])


@router.get("/sessions/{sessionId}/players/{playerId}", summary="One lesson for one participant.")
async def get_lesson(db: Database, actor: CurrentUser, session_id: SessionId, player_id: PlayerId) -> LessonView:
    viewer: Viewer = {"userId": actor["userId"], "providerId": actor["providerId"]}
    return await lessons.lesson_past(db, viewer, session_id, player_id)


@router.put("/coach/sessions/{sessionId}/players/{playerId}/note", summary="Save the shared lesson note. Empty or missing removes it.")
async def set_lesson_note(actor: CurrentUser, coach: CoachId, session_id: SessionId, player_id: PlayerId, note: LessonNote) -> LessonView:
    return await lessons.lesson_save_note(_viewer(actor, coach), session_id, player_id, note.note)


@router.put("/coach/sessions/{sessionId}/players/{playerId}/skills", summary="Set what a completed lesson worked on.")
async def set_lesson_skills(actor: CurrentUser, coach: CoachId, session_id: SessionId, player_id: PlayerId, focus: LessonSkills) -> LessonView:
    return await lessons.lesson_set_worked_on(_viewer(actor, coach), session_id, player_id, focus.skills)


@router.put("/coach/sessions/{sessionId}/players/{playerId}/levels/{skill}", summary="Set one participant's level on one skill, from 1 to 5.")
async def set_lesson_level(actor: CurrentUser, coach: CoachId, session_id: SessionId, player_id: PlayerId, skill: SkillName, tier: LessonTier) -> LessonView:
    return await lessons.lesson_set_level(_viewer(actor, coach), session_id, player_id, skill, tier.tier)
