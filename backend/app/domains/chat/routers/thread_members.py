from typing import Annotated

from fastapi import APIRouter, Header, Path, Query

from app.api.caller import CallerDep
from app.api.deps import QUEUES_NOTHING, SAME_PAGE, SAME_PAGE_IF_SENT, CurrentUser, Database, tracks
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.domains.chat.group_schemas import AddedMembers, ThreadName
from app.domains.chat.service import adult_group as groups
from app.domains.chat.service import class_members as class_chats
from app.domains.chat.service.members import leave_group, list_members
from app.domains.chat.types import AddMembersResult, MemberList, RenameResult, WebBinding

router = APIRouter(prefix="/threads", tags=["threads"], route_class=ApiRoute)
ThreadId = Annotated[str, Path(alias="threadId")]
MemberRef = Annotated[str, Path(alias="memberRef", pattern=r"^[A-Za-z0-9_-]{22}$")]
MentionPicker = Annotated[bool | None, Query(alias="mentionPicker")]
PageSession = Annotated[str | None, Header(alias="X-Page-Session")]


@router.get("/{threadId}/members", summary="Who is in a conversation and what you may do there.")
async def list_thread_members(
    db: Database, actor: CurrentUser, thread_id: ThreadId, who: CallerDep, mention_picker: MentionPicker = None, page_session: PageSession = None
) -> MemberList:
    web: WebBinding = {"authKind": who.auth_kind, "authSessionKey": who.auth_session_key, "chatBoundary": page_session}
    return await list_members(db, actor, thread_id, bool(mention_picker), web)


@router.post("/{threadId}/members", dependencies=[SAME_PAGE, ONCE, QUEUES_NOTHING], summary="Admin: add people you know to a group.")
async def add_thread_members(db: Database, actor: CurrentUser, thread_id: ThreadId, added: AddedMembers) -> AddMembersResult:
    if await class_chats.is_offering_chat(db, thread_id):
        return await class_chats.add_offering_members(db, actor, {"threadId": thread_id, "userIds": added.user_ids})
    return await groups.add_group_members(actor, {"threadId": thread_id, "userIds": added.user_ids})


@router.delete("/{threadId}/members/{memberRef}", status_code=204, dependencies=[SAME_PAGE, QUEUES_NOTHING], summary="Admin: remove one person from a group.")
async def remove_thread_member(db: Database, actor: CurrentUser, thread_id: ThreadId, member_ref: MemberRef) -> None:
    if await class_chats.is_offering_chat(db, thread_id):
        await class_chats.remove_offering_member(db, actor, {"threadId": thread_id, "memberRef": member_ref})
        return
    await groups.remove_group_member(actor, {"threadId": thread_id, "memberRef": member_ref})


@router.put("/{threadId}/name", dependencies=[SAME_PAGE, QUEUES_NOTHING], summary="Admin: rename a group of people you know.")
async def rename_thread(actor: CurrentUser, thread_id: ThreadId, name: ThreadName) -> RenameResult:
    return await groups.rename_group(actor, {"threadId": thread_id, "name": name.name})


@router.post("/{threadId}/leave", status_code=204, dependencies=[SAME_PAGE_IF_SENT, ONCE, tracks("chat.left")], summary="Leave a group chat.")
async def leave_thread(db: Database, actor: CurrentUser, thread_id: ThreadId, who: CallerDep, page_session: PageSession = None) -> None:
    web: WebBinding = {"authKind": who.auth_kind, "authSessionKey": who.auth_session_key, "chatBoundary": page_session}
    await leave_group(db, actor, thread_id, web)
