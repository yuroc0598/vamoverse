from typing import Annotated

from fastapi import APIRouter, Path, status

from app.api.deps import Admin, Database
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.core.bodies import Complete
from app.domains.coaches.schemas import SafetyReview
from app.domains.coaches.service import safety
from app.domains.coaches.types import PendingSafety

router = APIRouter(tags=["admin"], route_class=ApiRoute)
ProviderId = Annotated[str, Path(alias="providerId")]


@router.get("/admin/safety-checks", summary="Safety checks waiting for review.")
async def list_safety_checks(db: Database, _admin: Admin) -> Complete[PendingSafety]:
    return {"items": await safety.list_pending_safety(db)}


@router.post(
    "/admin/safety-checks/{providerId}/review",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[ONCE],
    summary="Approve or reject a coach's safety check.",
)
async def review_safety_check(db: Database, admin: Admin, provider_id: ProviderId, review: SafetyReview) -> None:
    await safety.review_safety_check(db, admin["userId"], provider_id, review.approve)
