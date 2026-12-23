from fastapi import APIRouter

from app.api.deps import CurrentUser
from app.api.route import ApiRoute
from app.domains.app_info.service import AppCapabilities, capabilities

router = APIRouter(tags=["app"], route_class=ApiRoute)


@router.get("/app/capabilities", summary="Which app surfaces are on for this build: connector, event details, find-me-by switches and the report redesign.")
async def get_capabilities(_account: CurrentUser) -> AppCapabilities:
    return capabilities()
