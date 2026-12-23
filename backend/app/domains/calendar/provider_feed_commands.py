from typing import Any

from app.commands.registry import Context, command
from app.domains.calendar.inputs import EmptyStrictInput, ProviderFeedInput
from app.domains.calendar.service.provider_feed import connect_provider_feed, disconnect_provider_feed, provider_feed_status


@command(
    "calendar.providerFeedStatus",
    access="user",
    mutates=False,
    assistant=False,
    summary="Check the Google and Outlook calendar feed states for your account, without returning private links.",
)
async def provider_feed_status_command(ctx: Context, _data: EmptyStrictInput) -> Any:
    return await provider_feed_status(ctx.db, ctx.user_id)


@command(
    "calendar.connectProviderFeed",
    access="user",
    mutates=True,
    assistant=False,
    pumps_delivery=False,
    tags=("provider-feed",),
    summary="Create or retrieve your private calendar subscription link for Google or Outlook. This does not sign in to that provider.",
)
async def connect_provider_feed_command(ctx: Context, data: ProviderFeedInput) -> Any:
    return await connect_provider_feed(ctx.user_id, data.provider)


@command(
    "calendar.disconnectProviderFeed",
    access="user",
    mutates=True,
    assistant=False,
    pumps_delivery=False,
    tags=("provider-feed",),
    summary="Revoke your Google or Outlook calendar feed link without changing your other calendar links.",
)
async def disconnect_provider_feed_command(ctx: Context, data: ProviderFeedInput) -> Any:
    return await disconnect_provider_feed(ctx.db, ctx.user_id, data.provider)
