from fastapi import APIRouter, status

from app.api.deps import CoachId, Database
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.domains.coaches.service import setup, todo
from app.domains.coaches.types import CoachSetup, CoachTodo, SetupFlow

router = APIRouter(prefix="/coach", tags=["coach"], route_class=ApiRoute)


@router.get("/setup", summary="Your new-coach checklist, or nothing once it is done or closed.")
async def get_coach_setup(db: Database, coach: CoachId) -> CoachSetup | None:
    return await setup.coach_setup(db, coach)


@router.get("/setup/steps", summary="Your setup steps with what is done and what is missing.")
async def get_coach_setup_steps(db: Database, coach: CoachId) -> SetupFlow:
    return await setup.setup_flow(db, coach)


@router.post("/setup/dismiss", dependencies=[ONCE], status_code=status.HTTP_204_NO_CONTENT, summary="Close the new-coach checklist for good.")
async def dismiss_coach_setup(db: Database, coach: CoachId) -> None:
    await setup.dismiss_coach_setup(db, coach)


@router.get("/todo", summary="What needs you next, or nothing when all is quiet.")
async def get_coach_todo(db: Database, coach: CoachId) -> CoachTodo | None:
    return await todo.coach_todo(db, coach)
