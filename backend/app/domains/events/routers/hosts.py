from typing import Annotated

from fastapi import APIRouter, Path, status

from app.api.deps import CurrentUser, Database, tracks
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.domains.events.schemas import AnswerHostInvite, HostInvite
from app.domains.events.service import cohosts
from app.domains.events.types import EventDetail, EventHostView

router = APIRouter(prefix="/host", tags=["events"], route_class=ApiRoute)
EventId = Annotated[str, Path(alias="eventId")]
HostId = Annotated[str, Path(alias="hostId")]


@router.post(
    "/events/{eventId}/hosts",
    dependencies=[ONCE, tracks("host.invited")],
    status_code=status.HTTP_201_CREATED,
    summary="Invite a co-host by name, @username, or mobile number.",
)
async def invite_host(db: Database, actor: CurrentUser, event_id: EventId, invite: HostInvite) -> EventHostView:
    return await cohosts.invite_host(db, actor, event_id, invite.email, invite.phone, invite.user_id)


@router.post(
    "/events/{eventId}/host-invite/respond",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[ONCE, tracks("host.answered", keep=["accept"])],
    summary="Accept or decline an invitation to co-host an event.",
)
async def answer_host_invite(db: Database, actor: CurrentUser, event_id: EventId, answer: AnswerHostInvite) -> None:
    await cohosts.answer_host_invite(db, actor, event_id, answer.accept)


@router.delete("/events/{eventId}/hosts/{hostId}", status_code=status.HTTP_204_NO_CONTENT, summary="Remove a co-host or cancel their invite.")
async def remove_host(db: Database, actor: CurrentUser, event_id: EventId, host_id: HostId) -> None:
    await cohosts.remove_host(db, actor, event_id, host_id)


@router.post("/events/{eventId}/hosts/{hostId}/allow", dependencies=[ONCE, tracks("host.allowed")], summary="Approve a co-host waiting for your approval.")
async def allow_host(db: Database, actor: CurrentUser, event_id: EventId, host_id: HostId) -> EventDetail:
    return await cohosts.allow_host(db, actor, event_id, host_id)


@router.post(
    "/events/{eventId}/hosts/{hostId}/deny",
    dependencies=[ONCE, tracks("host.denied")],
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Decline a co-host waiting for your approval.",
)
async def deny_host(db: Database, actor: CurrentUser, event_id: EventId, host_id: HostId) -> None:
    await cohosts.deny_host(db, actor, event_id, host_id)
