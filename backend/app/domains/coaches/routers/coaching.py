from fastapi import APIRouter

from app.api.deps import CurrentUser, Database
from app.api.route import ApiRoute
from app.domains.coaches.schemas import SetupCoaching
from app.domains.coaches.service import profile
from app.domains.coaches.types import ProviderSettings

router = APIRouter(tags=["me"], route_class=ApiRoute)


@router.put("/me/coaching", summary="Set up your coaching or hitting profile.")
async def set_up_coaching(db: Database, user: CurrentUser, setup: SetupCoaching) -> ProviderSettings:
    return await profile.require_provider(
        db, await profile.create_provider(db, user, offers_coaching=setup.offers_coaching, offers_hitting=setup.offers_hitting)
    )
