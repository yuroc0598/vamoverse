from typing import Annotated, Literal

from fastapi import APIRouter, Query

from app.api.deps import CoachId, CurrentUser, Database
from app.api.route import ApiRoute
from app.domains.calendar.service import coach_nav as nav
from app.domains.calendar.service import coach_offerings as offerings
from app.domains.calendar.types import CoachNav, OfferingsAll, OfferingsTab

router = APIRouter(route_class=ApiRoute, tags=["coach"])
Kind = Annotated[Literal["lessons", "hitting"], Query(alias="kind", description="Lessons or paid hitting times.")]


@router.get("/coach/nav", summary="The coach app layout: tabs, badges, menus and notices.")
async def get_coach_nav(db: Database, coach: CoachId, me: CurrentUser) -> CoachNav:
    return await nav.coach_nav(db, coach, me["userId"])


@router.get("/coach/offerings", summary="Every lesson type you made, and the camps and tournaments you host.")
async def list_offerings(db: Database, coach: CoachId, me: CurrentUser, kind: Kind) -> OfferingsAll:
    return await offerings.all_offerings(db, coach, me["userId"], kind)


@router.get("/coach/offerings-overview", summary="The Lessons or Paid hitting tab: coming up and your lesson types.")
async def get_offerings_overview(
    db: Database,
    coach: CoachId,
    me: CurrentUser,
    kind: Kind,
    schedule: Annotated[Literal["weekly", "once"], Query(alias="schedule", description="Weekly times or one-time times.")] = "weekly",
) -> OfferingsTab:
    return await offerings.offerings_tab(db, coach, me["userId"], kind, schedule)
