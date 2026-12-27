from __future__ import annotations

from typing import TYPE_CHECKING, Literal

from app.core import clock
from app.core.db import Db, maybe_one, tx
from app.core.errors import fail
from app.core.ids import new_id
from app.domains.accounts.service.contact import normalize_email, normalize_phone
from app.domains.events.repo import hosts as repo
from app.domains.events.service import cohost_invites as cards_svc
from app.domains.events.service import events as events_svc
from app.domains.events.service.views import list_hosts
from app.domains.notifications.service.outbox import enqueue
from app.domains.students.service.blocks import either_blocked
from app.shared.wording import EVENT_COPY

if TYPE_CHECKING:
    from app.domains.events.types import EventHostView, EventRow


async def notify_invite(db: Db, event: EventRow, user_id: str) -> None:
    await enqueue(
        db,
        {
            "userId": user_id,
            "kind": "event.host_invited",
            "title": f"{event['creatorName']} invited you to co-host {event['title']}",
            "body": "Accept to help run sign-ups and the event days.",
            "link": f"/events/{event['id']}",
            "dedupeKey": f"host_invited:{event['id']}:{user_id}",
        },
    )


async def invite_host(
    db: Db, event: EventRow, by_user_id: str, *, email: str | None = None, phone: str | None = None, user_id: str | None = None
) -> EventHostView:
    if normalize_email(email):
        raise fail.bad_request("Invite by name, @username, or phone — email invites are no longer supported.", {"reason": "email_invites_removed"})
    user = await maybe_one(db, repo.HOST_BY_USER, [user_id]) if user_id else None
    if user_id and user is None:
        raise fail.not_found("User")
    normalized_phone = normalize_phone(phone)
    if user is None and not normalized_phone:
        raise fail.bad_request("Choose a co-host by name, @username, or phone.", {"reason": "contact_required"})
    async with tx() as t:
        await events_svc.require_event_row(t, event["id"], for_update=True)
        if user is None:
            user = await maybe_one(t, repo.HOST_BY_PHONE, [normalized_phone])
        invite_email = user["email"] if user and user["email"] is not None else None
        mark_phone = user["phone"] if user and user["phone"] is not None else normalized_phone
        if user and (user["id"] == event["creatorUserId"] or user["id"] == by_user_id):
            raise fail.conflict("You’re already hosting this.", {"reason": "already_host"})
        existing = await maybe_one(t, repo.HOST_EXISTING, [event["id"], user["id"] if user else None, invite_email, mark_phone])
        if existing and existing["sameContact"]:
            raise fail.conflict("They’re already invited.", {"reason": "already_host"})
        host_id = new_id("eho")
        reach = user["id"] if user and not existing and not await either_blocked(t, by_user_id, user["id"]) else None
        await t.query(repo.HOST_INSERT, [host_id, event["id"], reach, invite_email, mark_phone, by_user_id])
        if reach:
            await notify_invite(t, event, reach)
            await cards_svc.post_invite_card(t, host_id, by_user_id, reach)
        hosts = await list_hosts(t, event["id"])
    host = next((host for host in hosts if host["hostId"] == host_id), None)
    assert host is not None
    return host


async def respond_host(db: Db, event: EventRow, user_id: str, accept: bool) -> Literal["declined", "accepted", "pending_host_approval"]:
    if accept and not await maybe_one(db, repo.PROVIDER_BY_USER, [user_id]):
        raise fail.bad_request(EVENT_COPY["cohostNotCoach"], {"reason": "not_a_coach"})
    rows = await db.query(repo.RESPOND_UPDATE, [event["id"], user_id, "accepted" if accept else "declined"])
    if not rows:
        raise fail.not_found("Invite")
    if not accept:
        return "declined"
    users = await db.query(repo.USER_CREATED, [user_id])
    user = users[0] if users else None
    fresh = user and clock.ms(user["createdAt"]) >= clock.ms(rows[0]["invitedAt"])
    who = await maybe_one(db, repo.USER_NAME, [user_id])
    name = who["name"] if who and who["name"] is not None else "Your co-host"
    if fresh:
        await db.query(repo.HOST_FRESH_UPDATE, [rows[0]["id"]])
        await enqueue(
            db,
            {
                "userId": event["creatorUserId"],
                "kind": "event.host_pending_approval",
                "title": f"{name} accepted your co-host invite for {event['title']}",
                "body": "Tap Allow to grant access, or Deny.",
                "link": f"/events/{event['id']}?tab=hosts",
                "dedupeKey": f"host_pending_approval:{event['id']}:{user_id}",
            },
        )
        return "pending_host_approval"
    await enqueue(
        db,
        {
            "userId": event["creatorUserId"],
            "kind": "event.host_accepted",
            "title": f"{name} is co-hosting {event['title']}",
            "body": "They can now see sign-ups, take attendance and message everyone.",
            "link": f"/events/{event['id']}?tab=hosts",
            "dedupeKey": f"host_accepted:{event['id']}:{user_id}",
        },
    )
    return "accepted"


async def allow_host(db: Db, event: EventRow, host_id: str) -> None:
    rows = await db.query(repo.ALLOW_UPDATE, [host_id, event["id"]])
    if not rows:
        raise fail.not_found("Co-host")
    if rows[0]["userId"]:
        await enqueue(
            db,
            {
                "userId": rows[0]["userId"],
                "kind": "event.host_approved",
                "title": f"You’re co-hosting {event['title']}",
                "body": "You can now see sign-ups, take attendance and message everyone.",
                "link": f"/events/{event['id']}",
                "dedupeKey": f"host_approved:{event['id']}:{rows[0]['userId']}",
            },
        )


async def deny_host(db: Db, event: EventRow, host_id: str) -> None:
    rows = await db.query(repo.DENY_UPDATE, [host_id, event["id"]])
    if not rows:
        raise fail.not_found("Co-host")
    if rows[0]["userId"]:
        await enqueue(
            db,
            {
                "userId": rows[0]["userId"],
                "kind": "event.host_denied",
                "title": "Co-host request not approved",
                "body": f"{event['creatorName']} didn't add you as a co-host for {event['title']}.",
                "link": "/events",
                "email": False,
                "sms": False,
                "dedupeKey": f"host_denied:{event['id']}:{rows[0]['userId']}",
            },
        )


async def remove_host(db: Db, event: EventRow, host_id: str) -> None:
    rows = await db.query(repo.REMOVE_UPDATE, [host_id, event["id"]])
    if not rows:
        raise fail.not_found("Co-host")
    if rows[0]["userId"]:
        await enqueue(
            db,
            {
                "userId": rows[0]["userId"],
                "kind": "event.host_removed",
                "title": f"You’re no longer co-hosting {event['title']}",
                "body": f"{event['creatorName']} removed you as a co-host.",
                "link": "/events",
                "dedupeKey": f"host_removed:{host_id}",
            },
        )


async def leave_event(db: Db, event: EventRow, user_id: str) -> None:
    rows = await db.query(repo.LEAVE_UPDATE, [event["id"], user_id])
    if not rows:
        raise fail.not_found("Co-host")


async def attach_pending_invites(db: Db, user_id: str) -> int:
    user = await maybe_one(db, repo.HOST_BY_USER, [user_id])
    if user is None or (not user["email"] and not user["phone"]):
        return 0
    attached = await db.query(repo.ATTACH_UPDATE, [user_id, user["email"], user["phone"]])
    for row in attached:
        found = await maybe_one(db, repo.ATTACH_EVENT, [row["eventId"]])
        if found:
            await notify_invite(db, found, user_id)
            await cards_svc.post_invite_card(db, row["hostId"], row["byUserId"], user_id)
    return len(attached)
