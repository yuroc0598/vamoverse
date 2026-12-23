from typing import Annotated

from fastapi import APIRouter, Path, status

from app.api.deps import CoachId, CurrentUser, Database, tracks
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.domains.students.schemas import SendInvites, TextInvites
from app.domains.students.service import invite_targets, invites, people
from app.domains.students.service import text_invites as texting
from app.domains.students.types import InvitePage, InviteResult, InviteTargets, TextInviteResult

router = APIRouter(prefix="/coach", tags=["invites"], route_class=ApiRoute)
PlayerId = Annotated[str, Path(alias="playerId")]


@router.get(
    "/invite-page",
    dependencies=[tracks("invite.page_viewed")],
    summary="Your invite page: the link and QR that add someone to your client list, and people you invited who have not joined yet.",
)
async def get_invite_page(db: Database, coach: CoachId) -> InvitePage:
    return await people.invite_page(db, coach)


@router.get(
    "/clients/{playerId}/invite-targets",
    summary="What you can invite one client to: a private time, lesson groups with a free seat, open camps and tournaments.",
)
async def list_invite_targets(db: Database, actor: CurrentUser, coach: CoachId, player_id: PlayerId) -> InviteTargets:
    return await invite_targets.invite_targets(db, {"providerId": coach, "userId": actor["userId"]}, player_id)


@router.post(
    "/invites",
    status_code=status.HTTP_201_CREATED,
    dependencies=[ONCE, tracks("invite.sent", count="playerIds")],
    summary="Invite clients to a camp or lesson group. Each family gets one notification and text with a sign-up link.",
)
async def send_invites(db: Database, coach: CoachId, wish: SendInvites) -> InviteResult:
    return await invites.send_invites(db, coach, wish)


@router.post("/text-invites", dependencies=[ONCE], summary="Text a plain join invite to up to 10 phone numbers, each with an optional name.")
async def text_invites(db: Database, actor: CurrentUser, coach: CoachId, wish: TextInvites) -> TextInviteResult:
    return await texting.text_invites(db, {"providerId": coach, "userId": actor["userId"]}, wish)
