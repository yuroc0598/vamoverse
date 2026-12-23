from typing import Annotated

from fastapi import APIRouter, Path, Request, status

from app.api.caller import CallerDep
from app.api.deps import CurrentUser, Database
from app.api.inside import OwnApi
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.core import settings
from app.domains.assistant.schemas import AssistantDecision, AssistantMessage
from app.domains.assistant.service import assistant
from app.domains.assistant.types import AssistantReply, History, ResolveOutcomes

router = APIRouter(prefix="/assistant", tags=["assistant"], route_class=ApiRoute)
ActionId = Annotated[str, Path(alias="actionId")]


@router.get("/messages", summary="The current assistant conversation.")
async def list_assistant_messages(db: Database, user: CurrentUser) -> History:
    return {"enabled": settings.ai_enabled(), **(await assistant.visible_history(db, user))}


@router.post("/messages", status_code=status.HTTP_201_CREATED, dependencies=[ONCE], summary="Ask the assistant to look something up or make changes.")
async def send_assistant_message(request: Request, db: Database, user: CurrentUser, who: CallerDep, message: AssistantMessage) -> AssistantReply:
    return await assistant.send_to_assistant(db, user, message.text, OwnApi(request.app, who))


@router.delete("/messages", status_code=status.HTTP_204_NO_CONTENT, summary="Start a new assistant conversation.")
async def clear_assistant(db: Database, user: CurrentUser) -> None:
    await assistant.new_thread(db, user)


@router.post("/actions/{actionId}/resolve", dependencies=[ONCE], summary="Confirm or cancel the changes the assistant proposed.")
async def resolve_assistant_action(
    request: Request, db: Database, user: CurrentUser, who: CallerDep, action_id: ActionId, decision: AssistantDecision
) -> ResolveOutcomes:
    return {"outcomes": await assistant.resolve_action(db, user, action_id, decision.decision, OwnApi(request.app, who))}
