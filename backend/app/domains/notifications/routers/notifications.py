from typing import Annotated

from fastapi import APIRouter, Query, status

from app.api.deps import Account, Database
from app.api.once import ONCE
from app.api.paging import PageOf
from app.api.route import ApiRoute
from app.domains.notifications.service import notifications
from app.domains.notifications.service.notifications import NotificationList

router = APIRouter(prefix="/notifications", tags=["notifications"], route_class=ApiRoute)


@router.get("", summary="Your recent notifications, newest first, and how many are unread.")
async def list_notifications(db: Database, actor: Account, page: PageOf, limit: Annotated[int, Query(ge=1, le=100)] = 30) -> NotificationList:
    return await notifications.list_notifications(db, actor["userId"], limit, page)


@router.post("/read", dependencies=[ONCE], status_code=status.HTTP_204_NO_CONTENT, summary="Mark all your notifications as read.")
async def mark_notifications_read(db: Database, actor: Account) -> None:
    await notifications.mark_read(db, actor["userId"])
