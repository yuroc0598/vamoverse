from typing import Annotated

from fastapi import APIRouter, Path

from app.api.deps import SAME_PAGE, CurrentUser, Database
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.core.errors import AppError
from app.core.unset import UNSET
from app.domains.chat.schemas import EditMessage, ReactionForm
from app.domains.chat.service import message_actions as actions
from app.domains.chat.types import Message, ReactionAnswer

router = APIRouter(prefix="/threads", tags=["threads"], route_class=ApiRoute)
ThreadId = Annotated[str, Path(alias="threadId", description="One of your conversations.")]
MessageId = Annotated[str, Path(alias="messageId", description="A message of this conversation.")]


def _mention(error: AppError) -> AppError:
    if error.reason != "mention_invalid":
        return error
    return AppError("invalid_input", error.message, error.details)


@router.patch("/{threadId}/messages/{messageId}", dependencies=[SAME_PAGE, ONCE], summary="Change the text of a message you wrote.")
async def edit_message(db: Database, actor: CurrentUser, thread_id: ThreadId, message_id: MessageId, edit: EditMessage) -> Message:
    try:
        return await actions.edit_message(
            db, actor, thread_id, message_id, edit.body, edit.mentions, edit.mention_spans if "mention_spans" in edit.model_fields_set else UNSET
        )
    except AppError as error:
        raise _mention(error) from error


@router.delete("/{threadId}/messages/{messageId}", dependencies=[SAME_PAGE, ONCE], summary="Delete a message you wrote.")
async def delete_message(db: Database, actor: CurrentUser, thread_id: ThreadId, message_id: MessageId) -> Message:
    return await actions.delete_message(db, actor, thread_id, message_id)


@router.put("/{threadId}/messages/{messageId}/reaction", dependencies=[SAME_PAGE], summary="React to a message; yours replaces any earlier one.")
async def put_reaction(db: Database, actor: CurrentUser, thread_id: ThreadId, message_id: MessageId, reaction: ReactionForm) -> ReactionAnswer:
    return await actions.put_reaction(db, actor, thread_id, message_id, reaction.emoji)


@router.delete("/{threadId}/messages/{messageId}/reaction", dependencies=[SAME_PAGE], summary="Take your reaction back.")
async def delete_reaction(db: Database, actor: CurrentUser, thread_id: ThreadId, message_id: MessageId) -> ReactionAnswer:
    return await actions.delete_reaction(db, actor, thread_id, message_id)
