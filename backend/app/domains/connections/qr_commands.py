from typing import Any

from app.commands.registry import Context, NoInput, command
from app.domains.connections import inputs
from app.domains.connections.service import qr as qr_service


@command(
    "qr.mine",
    access="user",
    mutates=False,
    verified_phone="exempt",
    tags=("qr",),
    summary="Get a private link to share your own adult non-provider profile.",
)
async def get_my_qr(ctx: Context, data: NoInput) -> Any:
    return await qr_service.mine_qr(ctx.db, ctx.me)


@command(
    "qr.resolve",
    access="user",
    mutates=False,
    verified_phone="exempt",
    tags=("qr",),
    summary="Preview an adult QR link without sending a connection request.",
)
async def resolve_qr(ctx: Context, data: inputs.ScanInput) -> Any:
    return await qr_service.resolve_qr(ctx.db, ctx.me, data.code)


@command(
    "qr.connect",
    access="user",
    mutates=True,
    verified_phone="exempt",
    tags=("qr",),
    summary="Send a connection request to the adult who shared the QR link.",
)
async def connect_qr(ctx: Context, data: inputs.ScanInput) -> Any:
    return await qr_service.connect_by_qr(ctx.me, data.code)
