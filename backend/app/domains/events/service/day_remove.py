from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.events.repo import withdrawals as repo
from app.domains.events.service import day_asks as day_asks_svc
from app.domains.events.service import day_outcomes as outcomes_svc
from app.domains.events.service import spot_fees as spot_fees_svc
from app.domains.events.service.money_back import ask_back, back_lines_for, owes_back, tell_organizer_to_pay_back
from app.domains.events.service.refunds import (
    advance_refund_first_day,
    day_share_cents,
    registration_owed,
    settle_to_price,
)
from app.domains.events.service.registration_records import (
    get_registration,
    lock_registration,
    no_effects,
    notify_booker,
)
from app.domains.events.service.registration_removal import remove_registration
from app.domains.events.service.waitlist import promote_event_waitlist
from app.domains.notifications.service.outbox import enqueue
from app.domains.payments.service.direct import claim_coach_text, claim_frees, claim_preview_text, sent_claim_of
from app.domains.payments.service.orders import money_back_for_spots
from app.shared.format import format_money
from app.shared.time import format_date_time

if TYPE_CHECKING:
    from app.domains.events.types import EventRow, RegistrationRow, Settled, SignupDayRemoveOutcome
    from app.domains.payments.service.orders import MoneyBack
    from app.domains.payments.types import SentClaim


async def remove_signup_day(t: Db, registration_id: str, day_id: str, reason: str | None, by_user_id: str) -> SignupDayRemoveOutcome:
    locked = await lock_registration(t, registration_id)
    event, reg = locked["event"], locked["reg"]
    if reg["status"] not in ("held", "confirmed", "offered"):
        raise fail.conflict("This sign-up can’t change days any more.", {"reason": "not_cancellable"})
    day = await maybe_one(t, repo.SIGNUP_DAY_GET, [day_id, event["id"]])
    if day is None:
        raise fail.not_found("Day")
    if day["status"] != "scheduled":
        raise fail.conflict("That day is already cancelled.", {"reason": "day_cancelled"})
    if clock.ms(day["startsAt"]) <= clock.ms(clock.business_now()):
        raise fail.conflict("That day has already started.", {"reason": "started"})
    if day_id not in reg["dayIds"]:
        raise fail.bad_request("That day isn’t part of this sign-up.", {"reason": "not_included"})
    scheduled = {d["id"] for d in await t.query(repo.SCHEDULED_DAYS, [event["id"]])}
    remaining = [d for d in reg["dayIds"] if d != day_id and d in scheduled]
    day_label = format_date_time(day["startsAt"], event["timezone"], {"hour": None, "minute": None})
    if not remaining:
        closed = await remove_registration(t, registration_id, "full", by_user_id)
        after = await get_registration(t, registration_id)
        after_price = after["priceCents"] if after else 0
        fee_back = max(0, reg["feeLeftCents"] - (after["feeLeftCents"] if after else 0))
        price_part = max(0, closed["refundedCents"] - fee_back)
        before_claim = sent_claim_of(reg)
        after_claim = sent_claim_of(after) if after else None
        claim_back = max(
            0,
            (after_claim["backCents"] if after_claim else (before_claim["amountCents"] if before_claim else 0))
            - (before_claim["backCents"] if before_claim else 0),
        )
        lines = back_lines_for(
            price_part=price_part,
            fee_part=max(0, closed["refundedCents"] - price_part),
            outside_back=reg["inHandCents"],
            pay_method=reg.get("payMethod"),
            claim_back=claim_back,
            claim_method=before_claim["method"] if before_claim else None,
            bill_drop=registration_owed(reg),
            held_drop=max(0, reg["priceCents"] - after_price - price_part) if reg["status"] in ("held", "offered") else 0,
        )
        return {
            "dayId": day_id,
            "dayLabel": day_label,
            "shareCents": reg["priceCents"],
            "refundedCents": closed["refundedCents"],
            "priceAfterCents": after_price,
            "remainingDays": 0,
            "wholeRemoved": True,
            "message": closed["message"],
            "back": money_back_for_spots(lines),
            "effects": closed["effects"],
        }
    return await _remove_day_reg(t, event, reg, registration_id, day_id, day_label, remaining, reason)


async def _remove_day_reg(
    t: Db, event: EventRow, reg: RegistrationRow, reg_id: str, day_id: str, day_label: str, remaining: list[str], reason: str | None
) -> SignupDayRemoveOutcome:
    scheduled = await t.query(repo.SCHEDULED_DAYS, [event["id"]])
    active = max(1, len([d for d in scheduled if d["id"] in reg["dayIds"]]))
    share = await day_share_cents(t, reg, active)
    owed_before = (
        (reg["balanceDueCents"] if reg["balanceDueCents"] is not None else reg["priceCents"] - reg["paidCents"])
        if reg["paymentStatus"] in ("due", "failed")
        else 0
    )
    claim = sent_claim_of(reg)
    effects = no_effects()
    await day_asks_svc.settle_asks(t, effects, event["id"], [day_id])
    settled = await settle_to_price(
        t, reg, max(0, reg["priceCents"] - share), effects, fee_cents=await spot_fees_svc.stored_day_fee(t, reg_id, day_id), day_id=day_id
    )
    claim_back = claim_frees(claim, settled["balanceDueCents"])
    await t.query(repo.SET_DAY_IDS, [reg_id, remaining])
    await outcomes_svc.record(
        t, reg_id, "coach", [{"dayId": day_id, "late": False, "fee": 0, "card": settled["refundedCents"], "outside": settled["outsideBackCents"]}]
    )
    await advance_refund_first_day(t, event["id"], reg_id, day_id)
    after = await get_registration(t, reg_id)
    after_price = after["priceCents"] if after else reg["priceCents"]
    organizer = event["creatorName"]
    if settled["refundedCents"]:
        money = f" {format_money(settled['refundedCents'])} is on its way back to you."
    elif reg["status"] in ("held", "offered"):
        money = f" The price is now {format_money(after_price)}."
    elif owed_before > settled["balanceDueCents"] and not claim_back:
        money = f" You now pay {format_money(owed_before - settled['balanceDueCents'])} less."
    else:
        money = ""
    preview = f" {claim_preview_text(organizer, claim, claim_back)}" if claim and claim_back else ""
    money += f"{ask_back(event, settled['outsideBackCents'], reg.get('payMethod'))}{preview}"
    when = f"{day_label}{f' ({reason})' if reason else ''}"
    await tell_organizer_to_pay_back(
        t, event, reg, settled["outsideBackCents"], f"{reg['playerName']} is off {day_label}.", f"event.money_back:{day_id}:{reg_id}"
    )
    await owes_back(t, reg, settled["outsideBackCents"], claim, claim_back, f"{reg['playerName']} off {day_label}", day_id=day_id)
    if claim:
        await t.query(repo.DAY_SENT_BACK_BUMP, [reg_id, claim_back])
    if claim and claim_back:
        await enqueue(
            t,
            {
                "userId": event["creatorUserId"],
                "kind": "payment.refund_directly",
                "title": f"Send {reg['playerName']} money back",
                "body": f"{event['title']}: {reg['playerName']} is off {day_label}.{claim_coach_text(reg['playerName'], claim, claim_back)}",
                "link": f"/events/{event['id']}?tab=signups",
                "dedupeKey": f"payment.refund_directly:{day_id}:{reg_id}",
            },
        )
    await notify_booker(
        t,
        reg,
        "event.day_cancelled",
        f"{event['title']}: off {day_label}",
        f"{reg['playerName']} · {when}.{money}",
        f"event.signup_day_removed:{reg_id}:{day_id}",
    )
    await promote_event_waitlist(t, event)
    return {
        "dayId": day_id,
        "dayLabel": day_label,
        "shareCents": share,
        "refundedCents": settled["refundedCents"],
        "priceAfterCents": after_price,
        "remainingDays": len(remaining),
        "wholeRemoved": False,
        "message": f"{reg['playerName']} is off {day_label}.{money}",
        "back": _takeoff_lines(reg, after, after_price, settled, owed_before, claim, claim_back),
        "effects": effects,
    }


def _takeoff_lines(
    reg: RegistrationRow,
    after: RegistrationRow | None,
    after_price: int,
    settled: Settled,
    owed_before: int,
    claim: SentClaim | None,
    claim_back: int,
) -> MoneyBack:
    fee_back = max(0, reg["feeLeftCents"] - (after["feeLeftCents"] if after else 0))
    price_part = max(0, settled["refundedCents"] - fee_back)
    lines = back_lines_for(
        price_part=price_part,
        fee_part=max(0, settled["refundedCents"] - price_part),
        outside_back=settled["outsideBackCents"],
        pay_method=reg.get("payMethod"),
        claim_back=claim_back,
        claim_method=claim["method"] if claim else None,
        bill_drop=max(0, owed_before - (registration_owed(after) if after else 0)),
        held_drop=max(0, reg["priceCents"] - after_price - price_part) if reg["status"] in ("held", "offered") else 0,
    )
    return money_back_for_spots(lines)
