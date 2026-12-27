from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db, tx
from app.core.errors import AppError, fail
from app.domains.accounts.service.contact import normalize_phone
from app.domains.events.repo import commands as repo
from app.domains.events.service import events as events_svc
from app.domains.events.service import invitations as invitations_svc
from app.domains.events.service import registration_records as records_svc
from app.domains.events.service import reminders as reminders_svc
from app.domains.events.service import views as views_svc
from app.domains.events.service.perms import require_perms
from app.domains.find.service import player_visibility as visibility_svc
from app.domains.schedule.service import phone_invites as phone_invites_svc

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.events.types import EventInvite, EventOptionView, EventPhoneInvite, EventRow, HeldInvite, InviteMessage, RegistrationReminder


async def invite_to_event(actor: Actor, event_id: str, option_id: str, player_id: str) -> EventInvite:
    async with tx() as t:
        direct = await invitations_svc.invite_to_option(t, actor, {"eventId": event_id, "optionId": option_id, "playerId": player_id})
    return {"registrationId": direct["registrationId"], "expiresAt": direct["expiresAt"]}


async def invite_phone_to_event(db: Db, actor: Actor, event_id: str, option_id: str, phone: str, name: str | None) -> EventPhoneInvite:
    number = normalize_phone(phone)
    if not number:
        raise fail.bad_request("Enter a valid phone number.", {"reason": "invalid_phone"})
    event = await events_svc.require_event_row(db, event_id)
    if event["kind"] not in ("camp", "match"):
        raise fail.forbidden("Invites are for camps.", {"reason": "event_not_camp"})
    if event["creatorProviderId"] != actor["providerId"]:
        raise fail.forbidden(f"Only the {'tournament' if event['kind'] == 'match' else 'camp'} organizer can invite.", {"reason": "not_organizer"})
    option = next((o for o in await views_svc.list_options(db, event) if o["id"] == option_id), None)
    if option is None:
        raise fail.not_found("Option")
    await phone_invites_svc.refuse_own_number(db, actor["userId"], number)
    player = await invitations_svc.player_for_verified_phone(db, number, event["audience"] == "juniors")
    if player:
        try:
            rows = await db.query(repo.PHONE_USER_SQL, [number])
            target = rows[0] if rows else None
            assert actor["providerId"] is not None
            if target and not await visibility_svc.phone_invite_allowed(db, actor["userId"], actor["providerId"], target["id"]):
                return {"ok": True, "registrationId": None, "inviteId": None}
            async with tx() as t:
                direct = await invitations_svc.invite_to_option(t, actor, {"eventId": event["id"], "optionId": option["id"], "playerId": player["id"]})
            return {"ok": True, "registrationId": direct["registrationId"], "inviteId": None}
        except Exception as error:
            details = error.details if isinstance(error, AppError) else None
            if not isinstance(details, dict) or details.get("reason") != "not_connected":
                raise
    held = await _hold_phone_invite(actor, event, option, number, name or number)
    await phone_invites_svc.text_invite(db, held["inviteId"], None, "event")
    return {"ok": True, "registrationId": None, "inviteId": held["inviteId"]}


async def _hold_phone_invite(actor: Actor, event: EventRow, option: EventOptionView, number: str, name: str) -> HeldInvite:
    assert actor["providerId"] is not None
    async with tx() as t:
        return await invitations_svc.hold_event_phone_invite(t, actor["providerId"], event["id"], option["id"], number, name)


async def cancel_event_invite(actor: Actor, invite_id: str) -> InviteMessage:
    async with tx() as t:
        done = await invitations_svc.cancel_invite(t, actor, invite_id=invite_id)
    return {"message": done["message"]}


async def cancel_registration_invite(actor: Actor, registration_id: str) -> InviteMessage:
    async with tx() as t:
        done = await invitations_svc.cancel_invite(t, actor, registration_id=registration_id)
    return {"message": done["message"]}


async def remind_registration(db: Db, actor: Actor, registration_id: str) -> RegistrationReminder:
    reg = await records_svc.require_registration(db, registration_id)
    await require_perms(db, actor, reg["eventId"], "canManageMoney")
    event = await events_svc.get_event_row(db, reg["eventId"])
    provider_id = actor["providerId"]
    if event is None or not provider_id or event["creatorProviderId"] != provider_id:
        raise fail.forbidden("Only the camp organizer can remind.", {"reason": "not_organizer"})
    async with tx() as t:
        done = await reminders_svc.remind_registration(t, provider_id, registration_id, actor["userId"])
    return {"remindedAt": done["remindedAt"], "nextAllowedAt": done["nextAllowedAt"]}


async def remind_event_invite(actor: Actor, registration_id: str) -> InviteMessage:
    async with tx() as t:
        done = await invitations_svc.remind_invite(t, actor, registration_id)
    return {"message": done["message"]}
