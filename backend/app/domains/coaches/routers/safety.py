from fastapi import APIRouter, status

from app.api.deps import CoachId, Database
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.domains.coaches.schemas import SafetyCheck
from app.domains.coaches.service import safety

router = APIRouter(tags=["coach"], route_class=ApiRoute)


@router.post(
    "/coach/safety-check",
    dependencies=[ONCE],
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Send your USTA Safe Play ID or background-check reference.",
)
async def submit_safety_check(db: Database, coach: CoachId, check: SafetyCheck) -> None:
    await safety.submit_safety_check(db, coach, check)
