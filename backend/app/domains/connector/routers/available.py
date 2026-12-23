from fastapi import APIRouter

from app.api.deps import CurrentUser
from app.api.route import ApiRoute
from app.core.bodies import Complete
from app.domains.connector.service import grants
from app.domains.connector.types import AvailableAgent

router = APIRouter(prefix="/available-ai-agents", tags=["agents"], route_class=ApiRoute)


@router.get("", summary="The agents you can add (Claude, ChatGPT, Other): name, address, and how to start connecting.")
async def list_available_agents(_user: CurrentUser) -> Complete[AvailableAgent]:
    return {"items": grants.list_connect_clients()["clients"]}
