from typing import Annotated

from fastapi import APIRouter, Path, status

from app.api.deps import CoachId, CurrentUser, Database
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.domains.events.schemas import PhoneInviteToEvent, PlayerInviteToEvent
from app.domains.events.service import event_invites
from app.domains.events.types import EventInvite, EventPhoneInvite, InviteMessage, RegistrationReminder

router = APIRouter(prefix="/host", tags=["events"], route_class=ApiRoute)
EventId = Annotated[str, Path(alias="eventId")]
OptionId = Annotated[str, Path(alias="optionId")]
InviteId = Annotated[str, Path(alias="inviteId")]
RegistrationId = Annotated[str, Path(alias="registrationId")]


@router.post(
    "/events/{eventId}/options/{optionId}/invites",
    status_code=status.HTTP_201_CREATED,
    dependencies=[ONCE],
    summary="Invite a player to one group of a camp.",
)
async def invite_to_event(coach: CoachId, actor: CurrentUser, event_id: EventId, option_id: OptionId, invite: PlayerInviteToEvent) -> EventInvite:
    return await event_invites.invite_to_event(actor, event_id, option_id, invite.player_id)


@router.post(
    "/events/{eventId}/options/{optionId}/phone-invites",
    status_code=status.HTTP_201_CREATED,
    dependencies=[ONCE],
    summary="Text a camp group invite to a phone number.",
)
async def invite_phone_to_event(
    db: Database, coach: CoachId, actor: CurrentUser, event_id: EventId, option_id: OptionId, invite: PhoneInviteToEvent
) -> EventPhoneInvite:
    return await event_invites.invite_phone_to_event(db, actor, event_id, option_id, invite.phone, invite.name)


@router.post("/event-invites/{inviteId}/cancel", dependencies=[ONCE], summary="Cancel a pending camp invite.")
async def cancel_event_invite(coach: CoachId, actor: CurrentUser, invite_id: InviteId) -> InviteMessage:
    return await event_invites.cancel_event_invite(actor, invite_id)


@router.post("/registrations/{registrationId}/cancel-invite", dependencies=[ONCE], summary="Cancel a pending camp invite for one registration.")
async def cancel_registration_invite(coach: CoachId, actor: CurrentUser, registration_id: RegistrationId) -> InviteMessage:
    return await event_invites.cancel_registration_invite(actor, registration_id)


@router.post("/registrations/{registrationId}/remind", dependencies=[ONCE], summary="Remind an unpaid signer to pay.")
async def remind_registration(db: Database, actor: CurrentUser, registration_id: RegistrationId) -> RegistrationReminder:
    return await event_invites.remind_registration(db, actor, registration_id)


@router.post("/registrations/{registrationId}/remind-invite", dependencies=[ONCE], summary="Remind a family about their pending camp invite.")
async def remind_event_invite(coach: CoachId, actor: CurrentUser, registration_id: RegistrationId) -> InviteMessage:
    return await event_invites.remind_event_invite(actor, registration_id)
