from fastapi import APIRouter

from app.api.deps import CoachId, Database
from app.api.route import ApiRoute
from app.domains.coaches.schemas import CoachPageChanges
from app.domains.coaches.service import mypage
from app.domains.coaches.types import MyPageState

router = APIRouter(prefix="/coach", tags=["coach"], route_class=ApiRoute)


@router.get("/page", summary="Your My page state: which sections show and your upcoming public sessions.")
async def get_coach_page(db: Database, coach: CoachId) -> MyPageState:
    return await mypage.my_page_state(db, coach)


@router.patch("/page", summary="Change your My page. What you leave out stays as it is.")
async def update_coach_page(db: Database, coach: CoachId, changes: CoachPageChanges) -> MyPageState:
    return await mypage.update_my_page(db, coach, changes)
