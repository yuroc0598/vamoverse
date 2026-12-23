from typing import Annotated, Literal

from fastapi import APIRouter, Path

from app.api.deps import QUEUES_NOTHING, CurrentUser, Database
from app.api.route import CalendarFeedRoute
from app.domains.calendar.service import provider_feed as feeds
from app.domains.calendar.types import ConnectedFeed, DisconnectedFeed, ProviderFeeds

router = APIRouter(route_class=CalendarFeedRoute, tags=["calendar"])
Provider = Annotated[Literal["google", "outlook"], Path(alias="provider", description="Which calendar: google or outlook.")]


@router.get("/calendar/feeds", summary="Your Google and Outlook calendar link states.")
async def get_calendar_feeds(db: Database, me: CurrentUser) -> ProviderFeeds:
    return await feeds.provider_feed_status(db, me["userId"])


@router.put("/calendar/feeds/{provider}", dependencies=[QUEUES_NOTHING], summary="Make your calendar link for Google or Outlook.")
async def connect_calendar_feed(me: CurrentUser, provider: Provider) -> ConnectedFeed:
    return await feeds.connect_provider_feed(me["userId"], provider)


@router.delete("/calendar/feeds/{provider}", dependencies=[QUEUES_NOTHING], summary="Revoke your calendar link for Google or Outlook.")
async def disconnect_calendar_feed(db: Database, me: CurrentUser, provider: Provider) -> DisconnectedFeed:
    await feeds.disconnect_provider_feed(db, me["userId"], provider)
    return {"provider": provider, "state": "disconnected"}
