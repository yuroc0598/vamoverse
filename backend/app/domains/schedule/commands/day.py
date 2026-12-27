from __future__ import annotations

from typing import Any

from app.commands.registry import Context, command
from app.domains.schedule.inputs import DayCancelInput, DayDate
from app.domains.schedule.service.day_cancel import cancel_provider_day, preview_day_cancel


@command(
    "day.cancelPreview",
    access="provider",
    mutates=False,
    summary="Before cancelling a whole day (rain): how many lessons and camp days, who will be told, who gets a card refund, and who you refund yourself by Venmo, Zelle or cash.",
)
async def day_cancel_preview(ctx: Context, data: DayDate) -> Any:
    return await preview_day_cancel(ctx.provider_id, ctx.user_id, data.date)


@command(
    "day.cancel",
    access="provider",
    mutates=True,
    summary="Cancel everything you have on a day (rain): every lesson and every camp day you organize, all at once. Everyone is told, card payers are refunded, and the rest of a camp goes on.",
)
async def day_cancel(ctx: Context, data: DayCancelInput) -> Any:
    return await cancel_provider_day(ctx.db, ctx.provider_id, ctx.user_id, data.date, data.reason, {"version": data.version})
