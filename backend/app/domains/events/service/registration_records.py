from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import text
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.events.repo.registration_records import (
    OPTION_LABEL,
    PAYER_NAME,
    REFUSE_DAYS,
    REGISTRATION_VIEW,
    hosts_for_event,
    registration_by_id,
)
from app.domains.events.repo.signing_up import TELL_ORDER, TELL_PAYER
from app.domains.events.service.events import require_event_row
from app.domains.events.service.links import registration_path
from app.domains.notifications.service.outbox import enqueue
from app.domains.payments.service.core import cancel_open_checkouts
from app.domains.payments.service.orders import players_text
from app.domains.students.service.joining import add_client
from app.shared.wording import ORDER_COPY

if TYPE_CHECKING:
    from app.domains.events.types import ConfirmedReg, EventRow, LockedRegistration, RegistrationRow, RegistrationView
    from app.domains.settlement.types import Effects

HOLD_MS = 30 * 60_000

OFFER_MS = 12 * 3_600_000

SELECTED_DAYS_CANCEL_BLOCKED = "This camp has sign-ups for chosen days, so a single day can’t be cancelled yet."


def no_effects() -> Effects:
    return {"refunds": [], "charges": []}


def add_effects(into: Effects, more: Effects) -> Effects:
    into["refunds"].extend(more["refunds"])
    into["charges"].extend(more["charges"])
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


async def option_label(db: Db, option_id: str) -> str:
    row = await maybe_one(db, OPTION_LABEL, [option_id])
    return row["label"] if row else ""


async def cancel_pending_checkouts(t: Db, registration_id: str) -> list[str]:
    return await cancel_open_checkouts(t, {"registrationId": registration_id})


async def refuse_selected_day_cancellation(t: Db, day_ids: list[str]) -> None:
    if not day_ids:
        return
    chosen = await maybe_one(t, REFUSE_DAYS, [day_ids])
    if chosen:
        raise fail.conflict(SELECTED_DAYS_CANCEL_BLOCKED, {"reason": "selected_days_cancel_blocked"})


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
