from typing import Annotated

from fastapi import APIRouter, Path, status

from app.api.deps import CurrentUser, Database
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.core.bodies import Complete
from app.domains.connector.schemas import AgentAllow, AgentLevel
from app.domains.connector.service import grants
from app.domains.connector.types import Agent, AgentAllowed, AgentGrant, AgentRevoked

router = APIRouter(prefix="/ai-agents", tags=["agents"], route_class=ApiRoute)
ClientId = Annotated[str, Path(alias="clientId", description="The AI agent client's id, not a coaching client.")]


@router.get("", summary="Your connected AI agents: name, level, connected date, last used.")
async def list_agents(db: Database, user: CurrentUser) -> Complete[Agent]:
    return {"items": (await grants.list_connect_grants(db, user["userId"]))["grants"]}


@router.post("", status_code=status.HTTP_201_CREATED, dependencies=[ONCE], summary="Allow an AI agent: records a pre-approval for a day.")
async def allow_agent(db: Database, user: CurrentUser, wish: AgentAllow) -> AgentAllowed:
    return await grants.allow_connect_grant(db, user["userId"], wish.client_key, wish.scopes)


@router.patch("/{clientId}", summary="Change an agent's level. Narrowing applies at once; adding access needs the Allow screen again.")
async def update_agent(db: Database, user: CurrentUser, client_id: ClientId, wish: AgentLevel) -> AgentGrant:
    return await grants.update_connect_scopes(db, user["userId"], client_id, wish.scopes)


@router.delete("/{clientId}", summary="Disconnect an AI agent at once: its access is revoked immediately.")
async def disconnect_agent(db: Database, user: CurrentUser, client_id: ClientId) -> AgentRevoked:
    return await grants.revoke_connect_grant(db, user["userId"], client_id)
