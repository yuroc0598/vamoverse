from typing import Any

from app.commands.registry import Context, NoInput, command
from app.domains.connections import inputs, qr_commands
from app.domains.connections.service import connections as conn


@command(
    "connections.request",
    access="user",
    mutates=True,
    summary="From Find \u2192 Players: ask someone to connect, with an optional note. Needs a verified phone; 20 a day. Refused if you\u2019re already connected, if they asked you first (accept theirs), or if you can\u2019t see them in Players. One request per pair at a time. A request lasts 30 days: until then it shows as sent to you whether or not they declined (declining is silent), and after that it\u2019s gone and you can ask again.",
)
async def request_connection(ctx: Context, data: inputs.ConnectionRequest) -> Any:
    return await conn.request_connection(ctx.db, ctx.me, data.user_id, data.note)


@command(
    "connections.requests",
    access="user",
    mutates=False,
    summary="The Requests filter in Chat: requests people sent you (Accept, Decline, Block, Report), and the ones you sent that are still waiting.",
)
async def list_connection_requests(ctx: Context, data: NoInput) -> Any:
    return await conn.list_requests(ctx.db, ctx.me)


@command(
    "connections.accept",
    access="user",
    mutates=True,
    summary="Accept a request: you\u2019re connected, and your 1:1 opens with one first line. The other person is told.",
)
async def accept_connection(ctx: Context, data: inputs.RequestInput) -> Any:
    return await conn.accept_request(ctx.db, ctx.me, data.request_id)


@command(
    "connections.decline",
    access="user",
    mutates=True,
    summary="Decline a request. The other person isn\u2019t told: to them it looks the same as a request nobody answered, and they can ask again 30 days after they sent it.",
)
async def decline_connection(ctx: Context, data: inputs.RequestInput) -> Any:
    await conn.decline_request(ctx.db, ctx.me, data.request_id)
    return {"declined": True}


@command(
    "connections.block",
    access="user",
    mutates=True,
    summary="Block the person who sent you a request: the request is declined and neither of you can find or message the other.",
)
async def block_connection(ctx: Context, data: inputs.RequestInput) -> Any:
    await conn.block_request(ctx.db, ctx.me, data.request_id, None)
    return {"blocked": True}


@command(
    "connections.report",
    access="user",
    mutates=True,
    summary="Report the person who sent you a request. We save the report, decline the request and block them.",
)
async def report_connection(ctx: Context, data: inputs.ConnectionReport) -> Any:
    await conn.block_request(ctx.db, ctx.me, data.request_id, {"reason": data.reason})
    return {"reported": True, "blocked": True}


@command(
    "connections.hideInvitation",
    access="user",
    mutates=True,
    summary="Delete an invitation from your Invitations list only. Pending invitations stop showing to you (answering still works from the request itself), past ones stay until you delete them, and the other person is never affected.",
)
async def hide_connection_invitation(ctx: Context, data: inputs.RequestInput) -> Any:
    await conn.hide_invitation(ctx.db, ctx.me, data.request_id)
    return {"hidden": True}


__all__ = ["qr_commands"]
