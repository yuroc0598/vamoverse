from typing import Annotated

from fastapi import APIRouter, Path

from app.api.deps import SAME_PAGE, CurrentUser, Database, tracks
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.domains.chat.group_schemas import NotifyChange, PinMove, ThreadMode, ThreadMuted, ThreadShowName, ThreadUnread
from app.domains.chat.service import thread_settings as settings
from app.domains.chat.service.members import set_show_name
from app.domains.chat.types import ModeResult, MovedState, MutedState, NotifyPayload, NotifyState, ShowNameState, UnreadState

router = APIRouter(prefix="/threads", tags=["threads"], route_class=ApiRoute)
ThreadId = Annotated[str, Path(alias="threadId")]


@router.put("/{threadId}/muted", dependencies=[tracks("chat.muted", keep=["muted"])], summary="Mute or unmute a conversation for yourself.")
async def mute_thread(db: Database, actor: CurrentUser, thread_id: ThreadId, muted: ThreadMuted) -> MutedState:
    await settings.set_muted(db, actor, thread_id, muted.muted)
    return {"muted": muted.muted}


@router.patch(
    "/{threadId}/notifications",
    dependencies=[tracks("chat.notify_set", keep=["tier", "mute"])],
    summary="Choose what notifies you in a group, or mute it for a while.",
)
async def update_thread_notifications(db: Database, actor: CurrentUser, thread_id: ThreadId, change: NotifyChange) -> NotifyState:
    if change.tier is not None:
        payload: NotifyPayload = {"tier": change.tier}
    else:
        assert change.mute is not None
        payload = {"mute": change.mute}
    return await settings.set_notify(db, actor, thread_id, payload)


@router.put("/{threadId}/unread", dependencies=[tracks("chat.marked", keep=["unread"])], summary="Mark a conversation read or unread for yourself.")
async def mark_thread_unread(db: Database, actor: CurrentUser, thread_id: ThreadId, unread: ThreadUnread) -> UnreadState:
    await settings.set_unread(db, actor, thread_id, unread.unread)
    return {"unread": unread.unread}


@router.put("/{threadId}/pin", status_code=204, dependencies=[tracks("chat.pinned")], summary="Pin a conversation to the top of your chat list.")
async def pin_thread(db: Database, actor: CurrentUser, thread_id: ThreadId) -> None:
    await settings.pin_thread(db, actor, thread_id)


@router.delete("/{threadId}/pin", status_code=204, dependencies=[tracks("chat.unpinned")], summary="Unpin a conversation from the top of your chat list.")
async def unpin_thread(db: Database, actor: CurrentUser, thread_id: ThreadId) -> None:
    await settings.unpin_thread(db, actor, thread_id)


@router.post("/{threadId}/pin/move", dependencies=[ONCE, tracks("chat.pin_moved")], summary="Move one of your pinned chats above another.")
async def move_thread_pin(db: Database, actor: CurrentUser, thread_id: ThreadId, move: PinMove) -> MovedState:
    return await settings.move_thread_pin(db, actor, thread_id, move.before_thread_id)


@router.post(
    "/{threadId}/hide",
    status_code=204,
    dependencies=[ONCE, tracks("chat.hidden")],
    summary="Hide a conversation from your chat list until a new message arrives.",
)
async def hide_thread(db: Database, actor: CurrentUser, thread_id: ThreadId) -> None:
    await settings.hide_thread(db, actor, thread_id)


@router.put(
    "/{threadId}/mode",
    dependencies=[SAME_PAGE, tracks("chat.mode_set", keep=["mode"])],
    summary="Switch a group between everyone talking and announcements only.",
)
async def set_thread_mode(db: Database, actor: CurrentUser, thread_id: ThreadId, mode: ThreadMode) -> ModeResult:
    return await settings.set_thread_mode(db, actor, thread_id, mode.mode)


@router.put(
    "/{threadId}/show-name",
    dependencies=[tracks("chat.show_name", keep=["show"])],
    summary="Show your real name and photo in one group instead of your made-up name.",
)
async def set_thread_show_name(db: Database, actor: CurrentUser, thread_id: ThreadId, show: ThreadShowName) -> ShowNameState:
    await set_show_name(db, actor, thread_id, show.show)
    return {"show": show.show}
