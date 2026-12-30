from __future__ import annotations

from typing import TYPE_CHECKING, TypedDict

from app.core import clock
from app.core import json as codec
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.core.ids import new_id
from app.domains.accounts.service.players import get_player
from app.domains.app_info.flags import report_v3_enabled
from app.domains.bookings.service.owed import reminded_today_error
from app.domains.chat.service.invite_lines import post_camp_invite_cancelled_line
from app.domains.chat.service.updates import post_update
from app.domains.connections.service.connections import require_connected_player
from app.domains.events.repo import invitations as repo
from app.domains.events.repo.pairing import DRAW_EXISTS
from app.domains.events.repo.signing_up import TELL_PAYER
from app.domains.events.service.events import event_span, require_event_row
from app.domains.events.service.links import registration_path
from app.domains.events.service.registration_records import lock_registration, notify_booker, require_registration
from app.domains.events.service.views import eligibility_for, limits_for, list_options
from app.domains.events.service.waitlist import promote_event_waitlist
from app.domains.notifications.service.outbox import enqueue
from app.domains.students.service.blocks import either_blocked, is_blocked, provider_user_id, require_can_reach, require_report_pair_not_blocked
from app.domains.students.service.importing import remove_invite
from app.shared.names import first_name

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor, Player
    from app.domains.events.types import (
        EventOptionView,
        EventRow,
        EventSpan,
        HeldInvite,
        IdRow,
        InviteMessage,
        InviteNames,
        InviteToOptionInput,
        JoinInvite,
        PhonePlayers,
        SentInvite,
    )


class InviteActor(TypedDict):
    userId: str
    providerId: str | None


INVITE_CONFIRM_BEFORE_MS = 24 * 3_600_000

INVITE_REMIND_GAP_MS = 24 * 3_600_000


async def invite_to_option(t: Db, actor: InviteActor, data: InviteToOptionInput, *, join_invite: JoinInvite | None = None) -> SentInvite:
    event = await require_event_row(t, data["eventId"], for_update=True)
    if event["kind"] not in ("camp", "match"):
        raise fail.forbidden("Invites are for camps.", {"reason": "event_not_camp"})
    noun = "tournament" if event["kind"] == "match" else "camp"
    if join_invite is None:
        if event["creatorProviderId"] != actor["providerId"]:
            raise fail.forbidden(f"Only the {noun} organizer can invite.", {"reason": "not_organizer"})
        join_provider_id = None
    else:
        if not await maybe_one(t, repo.JOIN_LINK, [data["optionId"], join_invite["inviteId"]]):
            raise fail.conflict("This invite was cancelled.", {"reason": "invite_cancelled"})
        join_provider_id = join_invite["providerId"]
    acting_provider_id = join_provider_id or actor["providerId"]
    assert acting_provider_id is not None
    options = await list_options(t, event)
    option = next((o for o in options if o["id"] == data["optionId"]), None)
    if option is None:
        raise fail.not_found("Option")
    if event["kind"] == "match" and await maybe_one(t, DRAW_EXISTS, [option["id"]]):
        raise fail.forbidden("The draw is made, so divisions are set.", {"reason": "draw_made"})
    player = await get_player(t, data["playerId"])
    if player is None:
        raise fail.not_found("Player")
    if not join_provider_id:
        other_user = player["userId"] if player["userId"] is not None else player["guardianUserId"]
        await require_connected_player(t, acting_provider_id, player["id"])
        await require_report_pair_not_blocked(t, await provider_user_id(t, acting_provider_id), other_user)
        await require_can_reach(t, acting_provider_id, other_user)
    span = await event_span(t, event["id"])
    eligibility = eligibility_for(
        limits_for(event, option),
        player,
        options={
            "age_on_date": span["startDate"] if span else None,
            "seats_left": option["seatsLeft"],
            "is_open": True,
            "already_registered": False,
            "what": "division" if event["kind"] == "match" else "camp",
        },
    )
    if not eligibility["eligible"]:
        raise fail.forbidden(
            eligibility["message"] if eligibility["message"] is not None else "Not eligible.",
            {"reason": eligibility["reason"] if eligibility["reason"] is not None else "not_eligible", "playerId": player["id"]},
        )
    if eligibility["waitlist"]:
        raise fail.forbidden("Full: invite to the waitlist instead.", {"reason": "group_full", "playerId": player["id"]})
    dupe = await maybe_one(t, repo.DUPE_STATUS, [option["id"], player["id"]])
    if dupe and dupe["status"] == "invited":
        raise fail.conflict("Already invited.", {"reason": "already_invited"})
    if dupe:
        raise fail.conflict("Already signed up.", {"reason": "already_registered"})
    names = await _invite_names(t, event, player)
    return await _send_invite(t, event, option, player, span, names, join_invite)


async def _invite_names(t: Db, event: EventRow, player: Player) -> InviteNames:
    family_user_id = player["guardianUserId"] if player["guardianUserId"] is not None else player["userId"]
    assert family_user_id is not None
    family_row = await maybe_one(t, TELL_PAYER, [family_user_id])
    coach_row = await maybe_one(t, repo.COACH_NAME, [event["creatorProviderId"]])
    coach = coach_row["name"] if coach_row and coach_row["name"] is not None else ""
    return {
        "family_user_id": family_user_id,
        "family": family_row["name"] if family_row and family_row["name"] is not None else player["displayName"],
        "coach": coach,
        "kid": first_name(player["displayName"]),
        "is_junior": bool(player["guardianUserId"]),
    }


async def _send_invite(
    t: Db,
    event: EventRow,
    option: EventOptionView,
    player: Player,
    span: EventSpan | None,
    names: InviteNames,
    join_invite: JoinInvite | None,
) -> SentInvite:
    now = clock.ms(clock.business_now())
    start = clock.ms(span["firstStartsAt"]) if span else now + 7 * 86400000
    day_before = start - INVITE_CONFIRM_BEFORE_MS
    expires_at = clock.from_ms(min(start, day_before if day_before >= now + 30 * 60_000 else max(now + 30 * 60_000, start - 2 * 3_600_000)))
    reg_id = new_id("reg")
    await t.query(
        repo.INVITE_INSERT,
        [
            reg_id,
            event["id"],
            option["id"],
            event["creatorProviderId"],
            player["id"],
            player["displayName"],
            names["family_user_id"],
            option["currentPriceCents"],
            expires_at,
        ],
    )
    await post_update(
        t,
        {
            "kind": "invite",
            "eventKey": f"invite:{reg_id}:invited",
            "actor": "coach",
            "target": {"direct": {"providerId": event["creatorProviderId"], "familyUserId": names["family_user_id"]}},
            "params": {
                "family": first_name(names["family"]),
                "item": f"{event['title']} for {names['kid']}" if names["is_junior"] else event["title"],
                "coach": first_name(names["coach"]),
                "headline": "Tournament invite" if event["kind"] == "match" else "Camp invite",
                "who": "you",
            },
            "subject": {"type": "registration", "id": reg_id},
        },
    )
    await enqueue(
        t,
        {
            "userId": names["family_user_id"],
            "kind": "invite.event",
            "title": f"{names['coach']} invited you to {event['title']}{f' for {names["kid"]}' if names['is_junior'] else ''}",
            "body": f"{event['title']} is holding a spot for {player['displayName']}. Sign up when ready.",
            "link": registration_path(reg_id),
            "dedupeKey": f"invite:{reg_id}",
        },
    )
    if join_invite:
        await mark_event_invite_delivered(t, option["id"], join_invite["inviteId"])
    return {"registrationId": reg_id, "expiresAt": expires_at}


async def phone_players(t: Db, user_id: str) -> PhonePlayers:
    self = await maybe_one(t, repo.SELF_PLAYER, [user_id])
    juniors = await t.query(repo.JUNIOR_PLAYERS, [user_id])
    return {"self": self, "junior": juniors[0] if len(juniors) == 1 else None}


def pick_phone_player(players: PhonePlayers, juniors_event: bool) -> IdRow | None:
    if juniors_event:
        return players["junior"]
    return players["self"] if players["self"] is not None else players["junior"]


async def player_for_verified_phone(t: Db, phone: str, juniors_event: bool) -> IdRow | None:
    user = await maybe_one(t, repo.PHONE_USER, [phone])
    return pick_phone_player(await phone_players(t, user["id"]), juniors_event) if user else None


async def hold_event_phone_invite(t: Db, provider_id: str, event_id: str, option_id: str, phone: str, name: str) -> HeldInvite:
    existing = await maybe_one(t, repo.CLIENT_INVITE_GET, [provider_id, phone])
    invite_id = existing["id"] if existing else new_id("inv")
    if not existing:
        await t.query(repo.CLIENT_INVITE_INSERT, [invite_id, provider_id, name, phone])
    linked = await maybe_one(t, repo.PHONE_LINK_GET, [option_id, invite_id])
    if not linked:
        await t.query(repo.PHONE_LINK_INSERT, [event_id, option_id, invite_id])
    return {"inviteId": invite_id, "alreadyInvited": bool(existing and linked)}


async def mark_event_invite_delivered(t: Db, option_id: str, invite_id: str) -> None:
    await t.query(repo.PHONE_LINK_DELIVERED, [option_id, invite_id])


async def deliver_waiting_events(t: Db, provider_id: str, user_id: str, invite_ids: list[str]) -> int:
    if not invite_ids:
        return 0
    verified = await maybe_one(t, repo.VERIFIED_PHONE, [user_id])
    if not verified or await is_blocked(t, provider_id, user_id):
        return 0
    if report_v3_enabled() and await either_blocked(t, await provider_user_id(t, provider_id), user_id):
        return 0
    account = await phone_players(t, user_id)
    if not account["self"] and not account["junior"]:
        return 0
    waiting = await t.query(repo.WAITING_INVITES, [invite_ids, provider_id, verified["phone"]])
    delivered = 0
    actor: InviteActor = {"userId": user_id, "providerId": None}
    for w in waiting:
        try:
            event = await require_event_row(t, w["eventId"])
            if event["creatorProviderId"] != provider_id or event["kind"] not in ("camp", "match"):
                await mark_event_invite_delivered(t, w["optionId"], w["inviteId"])
                continue
            span = await event_span(t, event["id"])
            if span is None or clock.ms(span["lastEndsAt"]) <= clock.ms(clock.business_now()):
                await mark_event_invite_delivered(t, w["optionId"], w["inviteId"])
                continue
            if event["status"] != "published":
                continue
            await t.query(repo.LOCK_OPTION, [w["optionId"]])
            option = next((o for o in await list_options(t, event) if o["id"] == w["optionId"]), None)
            if option is None:
                await mark_event_invite_delivered(t, w["optionId"], w["inviteId"])
                continue
            player = pick_phone_player(account, event["audience"] == "juniors")
            if player is None:
                continue
            dupe = await maybe_one(t, repo.DUPE_STATUS, [option["id"], player["id"]])
            if dupe:
                await mark_event_invite_delivered(t, w["optionId"], w["inviteId"])
                delivered += 1
                continue
            if option["seatsLeft"] > 0:
                await invite_to_option(
                    t,
                    actor,
                    {"eventId": event["id"], "optionId": option["id"], "playerId": player["id"]},
                    join_invite={"providerId": provider_id, "inviteId": w["inviteId"]},
                )
            else:
                await t.query(repo.WAITLIST_INSERT, [new_id("reg"), event["id"], option["id"], provider_id, player["id"], user_id, option["currentPriceCents"]])
                await mark_event_invite_delivered(t, w["optionId"], w["inviteId"])
            delivered += 1
        except Exception:
            pass
    return delivered


async def remind_invite(t: Db, actor: Actor, registration_id: str) -> InviteMessage:
    event = await require_event_row(t, (await require_registration(t, registration_id))["eventId"])
    if event["creatorProviderId"] != actor["providerId"]:
        raise fail.forbidden(f"Only the {'tournament' if event['kind'] == 'match' else 'camp'} organizer can remind.", {"reason": "not_organizer"})
    locked = await lock_registration(t, registration_id)
    reg = locked["reg"]
    if reg["status"] != "invited":
        raise fail.conflict("Only pending invites can be reminded.", {"reason": "not_invited"})
    rows = await t.query(repo.LAST_REMINDER, [registration_id])
    last = rows[0] if rows else None
    if last and last["sentAt"] and clock.ms(clock.now()) - clock.ms(last["sentAt"]) < INVITE_REMIND_GAP_MS:
        raise reminded_today_error(last["sentAt"], event["timezone"])
    name = first_name(reg["playerName"])
    await t.query(repo.REMINDER_INSERT, [new_id("prm"), registration_id, actor["userId"]])
    await notify_booker(
        t,
        reg,
        "event.invited",
        f"{event['title']}: invite reminder",
        f"{event['title']} is holding a spot for {reg['playerName']}. Sign up when ready.",
        f"event.invited:{reg['id']}",
    )
    return {"message": f"Reminder sent to {name}."}


async def cancel_invite(t: Db, actor: Actor, *, registration_id: str | None = None, invite_id: str | None = None) -> InviteMessage:
    if invite_id and not registration_id:
        link = await maybe_one(t, repo.CANCEL_LINK_EVENT, [invite_id])
        if not link:
            raise fail.not_found("Invite")
        event = await require_event_row(t, link["eventId"], for_update=True)
        if event["creatorProviderId"] != actor["providerId"]:
            raise fail.forbidden(f"Only the {'tournament' if event['kind'] == 'match' else 'camp'} organizer can cancel invites.", {"reason": "not_organizer"})
        await t.query(repo.CANCEL_DELETE_LINKS, [invite_id])
        leftover = await maybe_one(t, repo.CANCEL_LEFTOVER, [invite_id])
        if not leftover:
            assert actor["providerId"] is not None
            await remove_invite(t, actor["providerId"], invite_id)
        return {"message": "Invite cancelled."}
    assert registration_id is not None
    event = await require_event_row(t, (await require_registration(t, registration_id))["eventId"], for_update=True)
    if event["creatorProviderId"] != actor["providerId"]:
        raise fail.forbidden(f"Only the {'tournament' if event['kind'] == 'match' else 'camp'} organizer can cancel invites.", {"reason": "not_organizer"})
    locked = await lock_registration(t, registration_id)
    reg = locked["reg"]
    if reg["status"] != "invited":
        raise fail.conflict("Only pending invites can be cancelled.", {"reason": "not_invited"})
    await t.query(repo.CANCEL_WITHDRAW, [registration_id, actor["userId"]])
    await t.query(
        repo.CANCEL_CHANGE_INSERT, [new_id("erc"), registration_id, actor["userId"], codec.text({"status": "invited"}), codec.text({"status": "withdrawn"})]
    )
    from app.domains.todo.service.invite_endings import write_invite_ended

    await write_invite_ended(t, "cancel", registration_id=registration_id)
    await post_camp_invite_cancelled_line(t, registration_id)
    await notify_booker(
        t,
        reg,
        "event.invite_cancelled",
        f"{event['title']}: invite cancelled",
        f"The invite for {reg['playerName']} is off.",
        f"event.invite_cancelled:{registration_id}",
    )
    await promote_event_waitlist(t, event)
    return {"message": "Invite cancelled."}
