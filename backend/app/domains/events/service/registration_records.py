from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock, text
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.chat.service import camp_signup as chat_signup
from app.domains.events.repo import registration_payments as pay_repo
from app.domains.events.repo.registration_records import (
    OPTION_LABEL,
    PAYER_NAME,
    REGISTRATION_VIEW,
    hosts_for_event,
    registration_by_id,
)
from app.domains.events.repo.signing_up import TELL_ORDER, TELL_PAYER
from app.domains.events.service.events import event_span, require_event_row
from app.domains.events.service.links import registration_path
from app.domains.notifications.service.outbox import enqueue
from app.domains.payments.service.core import cancel_open_checkouts
from app.domains.payments.service.orders import players_text
from app.domains.students.service.joining import add_client
from app.domains.todo.repo import todo_completion as done_repo
from app.shared.wording import ORDER_COPY

if TYPE_CHECKING:
    from app.domains.events.types import ConfirmedReg, EventRow, LockedRegistration, RegistrationRow, RegistrationView
    from app.domains.settlement.types import Effects

HOLD_MS = 30 * 60_000

OFFER_MS = 12 * 3_600_000


def no_effects() -> Effects:
    return {"refunds": [], "charges": []}


def add_effects(into: Effects, more: Effects) -> Effects:
    into["refunds"].extend(more["refunds"])
    into["charges"].extend(more["charges"])
    if undecided := more.get("undecidedMoves"):
        into["undecidedMoves"] = [*(into.get("undecidedMoves") or []), *undecided]
    return into


async def get_registration(db: Db, registration_id: str, *, for_update: bool | None = None) -> RegistrationRow | None:
    return await maybe_one(db, registration_by_id(bool(for_update)), [registration_id])


async def require_registration(db: Db, registration_id: str) -> RegistrationRow:
    row = await get_registration(db, registration_id)
    if row is None:
        raise fail.not_found("Sign-up")
    return row


async def registration_view(db: Db, registration_id: str) -> RegistrationView:
    view = await maybe_one(db, REGISTRATION_VIEW, [registration_id])
    assert view is not None
    return view


async def lock_registration(t: Db, registration_id: str) -> LockedRegistration:
    first = await require_registration(t, registration_id)
    event = await require_event_row(t, first["eventId"], for_update=True)
    locked = await get_registration(t, registration_id, for_update=True)
    assert locked is not None
    return {"event": event, "reg": locked}


async def notify_booker(t: Db, reg: ConfirmedReg, kind: str, title: str, body: str, dedupe: str | None = None) -> None:
    await enqueue(t, {"userId": reg["bookedByUserId"], "kind": kind, "title": title, "body": body, "link": registration_path(reg["id"]), "dedupeKey": dedupe})


async def notify_hosts(
    t: Db, event: EventRow, kind: str, title: str, body: str, *, link: str | None = None, dedupe: str | None = None, co_hosts_only: bool | None = None
) -> None:
    hosts = await t.query(hosts_for_event(bool(co_hosts_only)), [event["id"]])
    for host in hosts:
        await enqueue(
            t,
            {
                "userId": host["userId"],
                "kind": kind,
                "title": title,
                "body": body,
                "link": link if link is not None else f"/events/{event['id']}?tab=signups",
                "dedupeKey": f"{dedupe}:{host['userId']}" if dedupe else None,
            },
        )


async def add_event_student(t: Db, event: EventRow, player_id: str | None) -> None:
    if player_id:
        await add_client(t, event["creatorProviderId"], player_id, "booking")


async def announce_confirmed(t: Db, event: EventRow, reg: ConfirmedReg, option_label: str) -> None:
    await notify_booker(
        t, reg, "event.registered", f"You’re signed up: {event['title']}", f"{reg['playerName']} · {option_label}.", f"event.registered:{reg['id']}"
    )
    await notify_hosts(
        t,
        event,
        "event.signup",
        f"{reg['playerName']} signed up for {event['title']}",
        f"{option_label}.{' No photos.' if not reg['photoConsent'] else ''}",
        dedupe=f"event.signup:{reg['id']}",
    )
    await chat_signup.post_camp_signed_up(t, event, [await require_registration(t, reg["id"])])


async def option_label(db: Db, option_id: str) -> str:
    row = await maybe_one(db, OPTION_LABEL, [option_id])
    return row["label"] if row else ""


async def cancel_pending_checkouts(t: Db, registration_id: str) -> list[str]:
    return await cancel_open_checkouts(t, {"registrationId": registration_id})


def hold_lapsed(reg: RegistrationRow) -> bool:
    now = clock.ms(clock.business_now())
    if reg["status"] == "held":
        ends = [e for e in (reg.get("holdExpiresAt"), reg.get("offerExpiresAt")) if e is not None]
        return bool(ends) and min(clock.ms(e) for e in ends) <= now
    if reg["status"] == "offered":
        exp = reg.get("offerExpiresAt")
        return exp is not None and clock.ms(exp) <= now
    return False


async def held_invite_started(t: Db, reg: RegistrationRow) -> bool:
    if reg["status"] not in ("held", "offered") or reg.get("offerExpiresAt") is None:
        return False
    span = await event_span(t, reg["eventId"])
    first = span["firstStartsAt"] if span else None
    if first is None or clock.ms(first) > clock.ms(clock.business_now()):
        return False
    let_in = reg.get("admittedAt")
    return let_in is None or clock.ms(let_in) < clock.ms(first)


async def end_lost_hold(t: Db, reg: RegistrationRow) -> str:
    started = await held_invite_started(t, reg)
    offer = reg.get("offerExpiresAt")
    claimed = reg["status"] == "held" and offer is not None
    spot_gone = not started and not hold_lapsed(reg)
    if spot_gone and reg.get("waitlistedAt") is not None:
        await t.query(pay_repo.BACK_TO_WAITLIST, [reg["id"]])
        if claimed:
            await t.query(done_repo.DELETE_DONE_ITEM, [reg["bookedByUserId"], f"event_invite:{reg['id']}"])
        return "waitlisted"
    if claimed and offer is not None and not started and clock.ms(offer) > clock.ms(clock.business_now()):
        await t.query(pay_repo.RESTORE_INVITE, [reg["id"]])
        await t.query(done_repo.DELETE_DONE_ITEM, [reg["bookedByUserId"], f"event_invite:{reg['id']}"])
        return "invited"
    await t.query(pay_repo.EXPIRE_LAPSED, [reg["id"]])
    if claimed:
        from app.domains.todo.service.invite_endings import write_invite_ended

        await write_invite_ended(t, "expire", registration_id=reg["id"])
    return "expired"


async def payer_name(t: Db, reg: RegistrationRow) -> str:
    row = await maybe_one(t, PAYER_NAME, [reg["bookedByUserId"]])
    name = row["name"] if row else None
    return name if name is not None else reg["playerName"]


async def tell_signed_up(t: Db, event: EventRow, regs: list[RegistrationRow]) -> None:
    names = players_text([r["playerName"] for r in regs])
    labels = ", ".join(dict.fromkeys([await option_label(t, r["optionId"]) for r in regs]))
    payer_row = await maybe_one(t, TELL_PAYER, [regs[0]["bookedByUserId"]])
    payer = payer_row["name"] if payer_row and payer_row["name"] is not None else ""
    order_row = await maybe_one(t, TELL_ORDER, [regs[0]["id"]])
    order_id = order_row["orderId"] if order_row else None
    order_key = order_id if order_id is not None else "null"
    for r in regs:
        await add_event_student(t, event, r["playerId"])
    await notify_booker(
        t,
        regs[0],
        "event.registered",
        text.fill(ORDER_COPY["signedUpTitle"], title=event["title"]),
        text.fill(ORDER_COPY["signedUpBody"], players=names, option=labels),
        f"order.signed_up:{order_key}",
    )
    await notify_hosts(
        t,
        event,
        "event.signup",
        text.fill(ORDER_COPY["coachSignedUpTitle"], players=names, title=event["title"]),
        f"{text.fill(ORDER_COPY['coachSignedUpBody'], payer=payer)}{'' if all(r['photoConsent'] for r in regs) else ' No photos.'}",
        dedupe=f"order.signed_up:{order_key}",
    )
    await chat_signup.post_camp_signed_up(t, event, regs)
