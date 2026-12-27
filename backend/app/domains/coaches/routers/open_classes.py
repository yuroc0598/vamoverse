from typing import Annotated

from fastapi import APIRouter, Path

from app.api.deps import CoachId, Database
from app.api.route import ApiRoute
from app.domains.coaches.schemas import OfferingVisibilityBody
from app.domains.coaches.service import open_classes as service
from app.domains.coaches.types import OfferingVisibility

router = APIRouter(prefix="/coach", tags=["coach"], route_class=ApiRoute)

OfferingId = Annotated[str, Path(alias="offeringId", description="One of your classes.")]


@router.put("/open-classes/{offeringId}/visibility", summary="Show or hide one class on your profile. Find and Calendar keep it.")
async def set_open_class_visibility(db: Database, coach: CoachId, offering_id: OfferingId, form: OfferingVisibilityBody) -> OfferingVisibility:
    return await service.set_offering_visibility(db, coach, offering_id, form.visible)
