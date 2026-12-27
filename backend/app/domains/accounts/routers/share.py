from typing import Annotated

from fastapi import APIRouter, Path, status

from app.api.deps import Database, VerifiedAccount
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.domains.accounts.routers import service_call
from app.domains.accounts.schemas import ShareTextBody
from app.domains.accounts.service import share as share_service
from app.domains.accounts.types import ShareTextList, ShareTextResent, ShareTextSent

router = APIRouter(prefix="/share", tags=["share"], route_class=ApiRoute)

InviteId = Annotated[str, Path(alias="inviteId", description="A number on your Not joined yet list.")]


@router.post(
    "/text-invites",
    dependencies=[ONCE],
    status_code=status.HTTP_201_CREATED,
    summary="Text your profile page to a phone number that hasn’t joined.",
)
async def send_share_text(db: Database, actor: VerifiedAccount, form: ShareTextBody) -> ShareTextSent:
    return await service_call(share_service.send_share_text(db, actor, form.phone))


@router.get("/text-invites", summary="Numbers you texted that haven’t joined yet, each once.")
async def list_share_texts(db: Database, actor: VerifiedAccount) -> ShareTextList:
    return await service_call(share_service.list_share_texts(db, actor))


@router.post("/text-invites/{inviteId}/resend", dependencies=[ONCE], summary="Text your profile page again to a number on the list.")
async def resend_share_text(db: Database, actor: VerifiedAccount, invite_id: InviteId) -> ShareTextResent:
    return await service_call(share_service.resend_share_text(db, actor, invite_id))


@router.delete("/text-invites/{inviteId}", status_code=status.HTTP_204_NO_CONTENT, summary="Remove a number from your Not joined yet list.")
async def remove_share_text(db: Database, actor: VerifiedAccount, invite_id: InviteId) -> None:
    await service_call(share_service.remove_share_text(db, actor, invite_id))
