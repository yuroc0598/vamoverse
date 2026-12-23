from fastapi import APIRouter

from app.api.deps import CoachId, CurrentUser, Database
from app.api.route import ApiRoute
from app.core.bodies import Complete
from app.domains.packages.service import packages
from app.domains.packages.types import PackagePurchase

router = APIRouter(route_class=ApiRoute, tags=["credits"])


@router.get("/credits", summary="Your package credits with each coach.")
async def list_credits(db: Database, me: CurrentUser) -> Complete[PackagePurchase]:
    return {"items": await packages.list_purchases(db, owner_user_id=me["userId"])}


@router.get("/coach/credits", summary="Packs the people you coach bought, and credits remaining.")
async def list_sold_credits(db: Database, coach: CoachId) -> Complete[PackagePurchase]:
    return {"items": await packages.list_purchases(db, provider_id=coach)}
