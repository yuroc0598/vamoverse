from typing import Any

from app.commands.adopt import adopt
from app.commands.registry import Context, command
from app.domains.connector.inputs import ConnectAllow, ConnectEmpty, ConnectRevoke, ConnectUpdateScopes
from app.domains.connector.schemas import AgentAllow, AgentLevel
from app.domains.connector.service import grants


@command(
    "connect.list",
    access="user",
    mutates=False,
    summary="Your connected AI agents: name, level (read only, or read and change), connected date, last used.",
)
async def list_connect(ctx: Context, data: ConnectEmpty) -> Any:
    return await grants.list_connect_grants(ctx.db, ctx.user_id)


@command(
    "connect.updateScopes",
    access="user",
    mutates=True,
    summary="Change an agent’s level: Read only, or Read and change. Narrowing applies at once; adding access needs the Allow screen again.",
)
async def update_scopes(ctx: Context, data: ConnectUpdateScopes) -> Any:
    wish = adopt(AgentLevel, data)
    return await grants.update_connect_scopes(ctx.db, ctx.user_id, data.client_id, wish.scopes)


@command(
    "connect.allow",
    access="user",
    mutates=True,
    summary="Allow an AI agent: records a pre-approval for a day. The agent signs in afterwards; the consent page approves within the chosen level.",
)
async def allow(ctx: Context, data: ConnectAllow) -> Any:
    wish = adopt(AgentAllow, data)
    return await grants.allow_connect_grant(ctx.db, ctx.user_id, wish.client_key, wish.scopes)


@command(
    "connect.revoke",
    access="user",
    mutates=True,
    summary="Disconnect an AI agent at once: its access is revoked immediately.",
)
async def revoke(ctx: Context, data: ConnectRevoke) -> Any:
    return await grants.revoke_connect_grant(ctx.db, ctx.user_id, data.client_id)


@command(
    "connect.clients",
    access="user",
    mutates=False,
    summary="The agents you can add (Claude, ChatGPT, Other): name, address, and how to start connecting.",
)
async def list_clients(_ctx: Context, data: ConnectEmpty) -> Any:
    return grants.list_connect_clients()
