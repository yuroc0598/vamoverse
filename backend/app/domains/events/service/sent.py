from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock, text
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.events.repo import sent as repo
from app.domains.events.repo import spot_fees as spot_repo
from app.domains.events.service.events import get_event_row
from app.domains.events.service.links import registration_path
from app.domains.events.service.refunds import registration_owed
from app.domains.events.service.registration_records import get_registration
from app.domains.notifications.service.outbox import enqueue
from app.domains.payments.service.direct import check_sent_method, get_payee, how_to_pay, pay_note_many, sent_text
from app.domains.payments.service.orders import players_text
from app.domains.payments.service.refunds_due import mark_refund_sent, refund_sent_text
from app.shared.events_format import camp_days_label
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.time import format_date_time
from app.shared.wording import ORDER_COPY, PAY_METHOD_LABELS

if TYPE_CHECKING:
    from app.domains.events.types import EventRow, LockedOwed, RegistrationRow
    from app.domains.payments.types import HowToPay
    from app.shared.types import SentMethod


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
            "note": await bill_note(db, event, reg),
            "claim": reg,
        }
    )


async def bill_note(db: Db, event: EventRow, reg: RegistrationRow) -> str:
    order = await maybe_one(db, repo.BILL_ORDER, [reg["id"]])
    siblings = await db.query(repo.BILL_SIBLINGS, [order["orderId"]]) if order and order["orderId"] else []
    rows = siblings or [{"playerName": reg["playerName"], "dayIds": reg["dayIds"]}]
    players = list(dict.fromkeys(first_name(r["playerName"]) for r in rows))
    scheduled = await db.query(spot_repo.EVENT_SCHEDULED_DAYS, [event["id"]])
    if any(r["dayIds"] is None for r in rows):
        picked = scheduled
    else:
        want = {day for r in rows for day in (r["dayIds"] or [])}
        picked = [d for d in scheduled if d["id"] in want]
    named = camp_days_label([d["starts_at"] for d in picked], [d["starts_at"] for d in scheduled], event["timezone"])
    if named is not None:
        return pay_note_many(event["title"], [named], players)
    days = [format_date_time(d["starts_at"], event["timezone"], {"weekday": None, "hour": None, "minute": None}) for d in picked]
    return pay_note_many(event["title"], days, players)


async def lock_owed(t: Db, registration_id: str) -> LockedOwed:
    first = await get_registration(t, registration_id)
    if first is None:
        raise fail.not_found("Sign-up")
    event = await get_event_row(t, first["eventId"], for_update=True)
    assert event is not None
    reg = await get_registration(t, registration_id, for_update=True)
    assert reg is not None
    return {"reg": reg, "event": event, "owed": registration_owed(reg)}


async def mark_registration_sent(t: Db, registration_id: str, method: SentMethod, seen_cents: int | None = None) -> None:
    locked = await lock_owed(t, registration_id)
    reg, event, owed = locked["reg"], locked["event"], locked["owed"]
    if not owed:
        raise fail.conflict("This is already paid.", {"reason": "nothing_owed"})
    if reg["sentAt"]:
        return
    if seen_cents is not None and seen_cents != owed:
        raise fail.conflict(f"The amount changed to {format_money(owed)}.", {"reason": "amount_changed", "amountCents": owed})
    payee = await get_payee(t, event["creatorProviderId"])
    check_sent_method(payee, event["methods"], method)
    rows = await t.query(repo.MARK_SENT, [registration_id, method, owed])
    sent_at = rows[0]["sentAt"]
    await t.query(repo.FREEZE_BILLED_DAYS, [registration_id])
    if reg["status"] == "late_cancelled":
        from app.domains.payments.service.claim_checks import open_claim_check

        await open_claim_check(
            t,
            {
                "providerId": reg["providerId"],
                "target": {"registrationId": registration_id},
                "claimCents": owed,
                "method": method,
                "claimedAt": sent_at,
                "backCents": max(0, owed - reg["priceCents"]),
                "reason": "Late fee after cancelling.",
            },
        )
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
    from app.domains.events.service import camp_money_lines as camp_lines

    await camp_lines.post_report_line(t, event, reg, reg["bookedByUserId"], owed, method, clock.ms(sent_at))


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
    from app.domains.events.service import camp_money_lines as camp_lines

    dues = await t.query(repo.DUES_BY_IDS, [done["ids"]])
    await camp_lines.post_refund_lines(t, event, reg, reg["bookedByUserId"], dues)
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
        await t.query(repo.FREEZE_BILLED_DAYS, [item["reg"]["id"]])
        if item["reg"]["status"] == "late_cancelled":
            from app.domains.payments.service.claim_checks import open_claim_check

            await open_claim_check(
                t,
                {
                    "providerId": item["reg"]["providerId"],
                    "target": {"registrationId": item["reg"]["id"]},
                    "claimCents": item["owed"],
                    "method": method,
                    "claimedAt": at,
                    "backCents": max(0, item["owed"] - item["reg"]["priceCents"]),
                    "reason": "Late fee after cancelling.",
                },
            )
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
    from app.domains.events.service import camp_money_lines as camp_lines

    await camp_lines.post_report_line(t, event, owing[0]["reg"], owing[0]["reg"]["bookedByUserId"], total, method, clock.ms(at))
