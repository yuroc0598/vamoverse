from typing import Annotated

from fastapi import APIRouter, Path, status

from app.api.deps import CoachId, CurrentUser, Database
from app.api.once import ONCE
from app.api.paging import PageOf
from app.api.route import ApiRoute
from app.core.bodies import Page
from app.domains.chat.schemas import EditBroadcast, NewBroadcast
from app.domains.chat.service import broadcasts
from app.domains.chat.types import (
    BroadcastAudience,
    BroadcastChanged,
    BroadcastCreated,
    BroadcastDetail,
    BroadcastItem,
    BroadcastRetried,
)

router = APIRouter(prefix="/coach/broadcasts", tags=["broadcasts"], route_class=ApiRoute)
BroadcastId = Annotated[str, Path(alias="broadcastId", description="One of your broadcasts.")]


@router.get("/audience", summary="Who a message to all students would reach.")
async def broadcast_audience(db: Database, coach: CoachId, actor: CurrentUser) -> BroadcastAudience:
    return await broadcasts.audience(db, actor)


@router.post("", dependencies=[ONCE], status_code=status.HTTP_201_CREATED, summary="Send one message to all students, in private chats or as one group.")
async def create_broadcast(db: Database, coach: CoachId, actor: CurrentUser, data: NewBroadcast) -> BroadcastCreated:
    return await broadcasts.create_broadcast(db, actor, data)


@router.get("", summary="Your broadcasts, newest first.")
async def list_broadcasts(db: Database, coach: CoachId, actor: CurrentUser, page: PageOf) -> Page[BroadcastItem]:
    return await broadcasts.list_broadcasts(db, actor, page)


@router.get("/{broadcastId}", summary="One broadcast with its deliveries.")
async def get_broadcast(db: Database, coach: CoachId, actor: CurrentUser, broadcast_id: BroadcastId) -> BroadcastDetail:
    return await broadcasts.broadcast_detail(db, actor, broadcast_id)


@router.patch("/{broadcastId}", summary="Change the text of a broadcast everywhere it still differs.")
async def edit_broadcast(db: Database, coach: CoachId, actor: CurrentUser, broadcast_id: BroadcastId, data: EditBroadcast) -> BroadcastChanged:
    return await broadcasts.patch_broadcast(db, actor, broadcast_id, data)


@router.delete("/{broadcastId}", summary="Delete a broadcast everywhere it can still be reached.")
async def delete_broadcast(db: Database, coach: CoachId, actor: CurrentUser, broadcast_id: BroadcastId) -> BroadcastChanged:
    return await broadcasts.delete_broadcast(db, actor, broadcast_id)


@router.post("/{broadcastId}/retry", dependencies=[ONCE], summary="Send the current text again to the failed deliveries.")
async def retry_broadcast(db: Database, coach: CoachId, actor: CurrentUser, broadcast_id: BroadcastId) -> BroadcastRetried:
    return await broadcasts.retry_broadcast(db, actor, broadcast_id)
