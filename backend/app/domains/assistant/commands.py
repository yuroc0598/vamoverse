from typing import Any

from app.api.caller import Caller
from app.api.inside import OwnApi
from app.commands.adopt import adopt
from app.commands.registry import Context, NoInput, command
from app.core import settings
from app.domains.assistant.inputs import AssistantResolve, AssistantSend
from app.domains.assistant.schemas import AssistantDecision, AssistantMessage
from app.domains.assistant.service import assistant
from app.domains.assistant.service.assistant import new_thread


def _own_api(ctx: Context) -> OwnApi:
    from app.main import app

    return OwnApi(app, Caller(actor=ctx.actor, ip=ctx.ip, client=ctx.client or "app"))


@command(
    "assistant.send",
    access="user",
    mutates=True,
    assistant=False,
    summary="Ask the assistant to look something up or make changes (changes need confirmation).",
)
async def send(ctx: Context, data: AssistantSend) -> Any:
    wish = adopt(AssistantMessage, data)
    return await assistant.send_to_assistant(ctx.db, ctx.me, wish.text, _own_api(ctx))


@command(
    "assistant.resolve",
    access="user",
    mutates=True,
    assistant=False,
    summary="Confirm or cancel the changes the assistant proposed.",
)
async def resolve(ctx: Context, data: AssistantResolve) -> Any:
    wish = adopt(AssistantDecision, data)
    return {"outcomes": await assistant.resolve_action(ctx.db, ctx.me, data.action_id, wish.decision, _own_api(ctx))}


@command(
    "assistant.history",
    access="user",
    mutates=False,
    assistant=False,
    summary="The current assistant conversation.",
)
async def history(ctx: Context, data: NoInput) -> Any:
    return {"enabled": settings.ai_enabled(), **(await assistant.visible_history(ctx.db, ctx.me))}


@command(
    "assistant.reset",
    access="user",
    mutates=True,
    assistant=False,
    summary="Start a new assistant conversation.",
)
async def reset(ctx: Context, data: NoInput) -> Any:
    await new_thread(ctx.db, ctx.me)
    return {"ok": True}
