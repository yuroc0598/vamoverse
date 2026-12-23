from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock, text
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.events.repo import sent as repo
from app.domains.events.service.events import event_span, get_event_row
from app.domains.events.service.links import registration_path
from app.domains.events.service.refunds import registration_owed
from app.domains.events.service.registration_records import get_registration
from app.domains.notifications.service.outbox import enqueue
from app.domains.payments.service.direct import check_sent_method, get_payee, how_to_pay, pay_note, sent_text
from app.domains.payments.service.orders import players_text
from app.domains.payments.service.refunds_due import mark_refund_sent, refund_sent_text
from app.shared.format import format_money
from app.shared.wording import ORDER_COPY, PAY_METHOD_LABELS

if TYPE_CHECKING:
    from app.core.clock import Instant
    from app.domains.events.types import EventRow, LockedOwed, RegistrationRow
    from app.domains.payments.types import HowToPay
    from app.shared.types import SentMethod


async def first_day(db: Db, event: EventRow) -> Instant:
    span = await event_span(db, event["id"])
    return span["firstStartsAt"] if span else clock.now()


async def registration_how_to_pay(db: Db, event: EventRow, reg: RegistrationRow, total: int | None = None) -> HowToPay | None:
    owed = total if total is not None else registration_owed(reg)
    if not owed:
        return None
    return how_to_pay(
        {
            "payee": await get_payee(db, event["creatorProviderId"]),
            "accepted": event["methods"],
            "chosen": reg["payMethod"],
            "amountCents": owed,
            "note": pay_note(event["title"], await first_day(db, event), event["timezone"], reg["playerName"]),
            "claim": reg,
        }
    )


async def lock_owed(t: Db, registration_id: str) -> LockedOwed:
    first = await get_registration(t, registration_id)
    if first is None:
        raise fail.not_found("Sign-up")
    event = await get_event_row(t, first["eventId"], for_update=True)
    assert event is not None
    reg = await get_registration(t, registration_id, for_update=True)
    assert reg is not None
    return {"reg": reg, "event": event, "owed": registration_owed(reg)}


async def mark_registration_sent(t: Db, registration_id: str, method: SentMethod) -> None:
    locked = await lock_owed(t, registration_id)
    reg, event, owed = locked["reg"], locked["event"], locked["owed"]
    if not owed:
        raise fail.conflict("This is already paid.", {"reason": "nothing_owed"})
    if reg["sentAt"]:
        return
    payee = await get_payee(t, event["creatorProviderId"])
    check_sent_method(payee, event["methods"], method)
    rows = await t.query(repo.MARK_SENT, [registration_id, method, owed])
    sent_at = rows[0]["sentAt"]
    await enqueue(
        t,
        {
            "userId": payee["userId"],
            "kind": "payment.sent",
            "title": sent_text(reg["playerName"], owed, method),
            "body": f"{event['title']}. Check your {PAY_METHOD_LABELS[method]} and mark it paid.",
            "link": f"/events/{event['id']}?tab=signups",
            "dedupeKey": f"payment.sent:{registration_id}:{clock.ms(sent_at)}",
        },
    )


async def registration_refund_sent(t: Db, registration_id: str, by_user_id: str, refund_id: str | None = None) -> bool:
    locked = await lock_owed(t, registration_id)
    reg, event = locked["reg"], locked["event"]
    done = await mark_refund_sent(t, {"registrationId": registration_id}, by_user_id, refund_id)
    if not done:
        return False
    await enqueue(
        t,
        {
            "userId": reg["bookedByUserId"],
            "kind": "payment.refund_sent",
            "title": refund_sent_text(event["creatorName"], done["amountCents"], done["method"]),
            "body": f"{event['title']} · {reg['playerName']}.",
            "link": registration_path(registration_id),
            "dedupeKey": f"payment.refund_sent:{','.join(done['ids'])}",
        },
    )
    return True


async def mark_registration_order_sent(t: Db, order_id: str, method: SentMethod) -> None:
    ids = await t.query(repo.ORDER_REG_IDS, [order_id])
    if not ids:
        raise fail.not_found("Sign-up")
    locked = []
    for row in ids:
        locked.append(await lock_owed(t, row["id"]))
    owing = [item for item in locked if item["owed"] > 0 and not item["reg"]["sentAt"]]
    if not owing:
        if any(item["owed"] > 0 for item in locked):
            return
        raise fail.conflict("This is already paid.", {"reason": "nothing_owed"})
    event = owing[0]["event"]
    payee = await get_payee(t, event["creatorProviderId"])
    check_sent_method(payee, event["methods"], method)
    at = (await t.query(repo.CLOCK_NOW, []))[0]["at"]
    for item in owing:
        await t.query(repo.SET_SENT_AT, [item["reg"]["id"], method, item["owed"], at])
    total = sum(item["owed"] for item in owing)
    payer_row = await maybe_one(t, repo.SENT_PAYER, [owing[0]["reg"]["bookedByUserId"]])
    payer = payer_row["name"] if payer_row and payer_row["name"] is not None else ""
    await enqueue(
        t,
        {
            "userId": payee["userId"],
            "kind": "payment.sent",
            "title": text.fill(
                ORDER_COPY["sentTitle"],
                payer=payer,
                amount=format_money(total),
                method=PAY_METHOD_LABELS[method],
                players=players_text([item["reg"]["playerName"] for item in owing]),
            ),
            "body": text.fill(ORDER_COPY["sentBody"], title=event["title"], method=PAY_METHOD_LABELS[method]),
            "link": f"/events/{event['id']}?tab=signups",
            "dedupeKey": f"order.sent:{order_id}:{clock.ms(at)}",
        },
    )
