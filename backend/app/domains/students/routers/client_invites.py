from typing import Annotated

from fastapi import APIRouter, Path, status

from app.api.deps import CoachId, Database, tracks
from app.api.once import ONCE
from app.api.route import ONLY_READS, ApiRoute
from app.core.bodies import Complete
from app.domains.students.schemas import NewClientInvites, PreviewInvites
from app.domains.students.service import importing
from app.domains.students.types import ImportPreview, ImportResult, Invite

router = APIRouter(prefix="/coach/client-invites", tags=["clients"], route_class=ApiRoute)
InviteId = Annotated[str, Path(alias="inviteId")]


@router.get("", summary="People you invited who have not joined your client list yet, with the text to send them.")
async def list_client_invites(db: Database, coach: CoachId) -> Complete[Invite]:
    return {"items": await importing.list_invites(db, coach)}


@router.post(
    "",
    status_code=status.HTTP_201_CREATED,
    dependencies=[ONCE, tracks("invite.contacts_saved", count="contacts")],
    summary="Save people you want to invite, as rows or as pasted text with one person per line.",
)
async def add_client_invites(db: Database, coach: CoachId, wish: NewClientInvites) -> ImportResult:
    return await importing.add_client_invites(db, coach, wish)


@router.post(
    "/preview", openapi_extra=ONLY_READS, summary="Preview pasted contacts before saving them: who is ready to add and which lines need an email or phone."
)
async def preview_client_invites(db: Database, coach: CoachId, wish: PreviewInvites) -> ImportPreview:
    return await importing.preview_invite_counts(db, coach, wish.text)


@router.delete("/{inviteId}", status_code=status.HTTP_204_NO_CONTENT, summary="Remove a pending invite.")
async def remove_client_invite(db: Database, coach: CoachId, invite_id: InviteId) -> None:
    await importing.remove_invite(db, coach, invite_id)
