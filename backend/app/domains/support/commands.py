from typing import Any

from app.commands.registry import Context, command
from app.domains.support.inputs import SupportSendInput
from app.domains.support.service import send_support_message


@command(
    "support.send",
    access="user",
    mutates=True,
    assistant=False,
    verified_phone="exempt",
    level_gate="exempt",
    summary="Send a message to Vamoverse support from your own account. It is saved for support to read; nothing is emailed or texted from here.",
)
async def send_support(ctx: Context, data: SupportSendInput) -> Any:
    return await send_support_message(ctx.db, ctx.user_id, data.message)
