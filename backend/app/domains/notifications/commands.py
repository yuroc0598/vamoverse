from typing import Any

from app.commands.registry import Context, NoInput, command
from app.domains.notifications import inputs
from app.domains.notifications.service import notifications
from app.domains.notifications.service.preferences import read_preferences, write_preferences
from app.domains.notifications.types import PreferenceChange


@command(
    "notifications.list", access="user", verified_phone="exempt", mutates=False, summary="Your recent notifications (newest first) and how many are unread."
)
async def list_notifications(ctx: Context, data: inputs.NotificationsList) -> Any:
    found = await notifications.list_notifications(ctx.db, ctx.user_id, data.limit, None)
    return {"items": found["items"][: data.limit], "unread": found["unread"]}


@command("notifications.markRead", access="user", verified_phone="exempt", mutates=True, assistant=False, summary="Mark all your notifications as read.")
async def mark_read(ctx: Context, data: NoInput) -> Any:
    await notifications.mark_read(ctx.db, ctx.user_id)
    return {"ok": True}


@command(
    "notifications.preferences",
    access="user",
    verified_phone="exempt",
    mutates=False,
    summary="Your notification categories, reminders and quiet hours. A new account has everything on and quiet hours off.",
)
async def get_preferences(ctx: Context, data: NoInput) -> Any:
    return await read_preferences(ctx.db, ctx.user_id)


@command(
    "notifications.setPreferences",
    access="user",
    verified_phone="exempt",
    mutates=True,
    assistant=False,
    summary="Change any of your notification categories, the 24-hour and 2-hour reminders, or quiet hours (HH:MM in your time zone). Quiet hours hold push only; other channels are unchanged.",
)
async def set_preferences(ctx: Context, data: inputs.NotificationsSetPreferences) -> Any:
    return await write_preferences(ctx.db, ctx.user_id, PreferenceChange(**data.plain()))
