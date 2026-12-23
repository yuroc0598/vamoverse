from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock, text
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.core.numbers import round_half_up
from app.domains.events.repo import withdrawals as repo
from app.domains.events.repo.waitlist import HELD_ORDER
from app.domains.events.service import withdrawal_days
from app.domains.events.service.events import event_span
from app.domains.events.service.pairing import on_entry_closing
from app.domains.events.service.refunds import (
    ask_back,
    cancel_terms_for,
    claim_back_for,
    money_back_on_close,
    owes_back,
    refund_pct_for,
    refund_up_to,
    settle_to_price,
    status_after_closing,
)
from app.domains.events.service.registration_records import (
    cancel_pending_checkouts,
    get_registration,
    lock_registration,
    no_effects,
    notify_booker,
    notify_hosts,
)
from app.domains.events.service.waitlist import promote_event_waitlist
from app.domains.payments.service.direct import CLEAR_CLAIM, claim_coach_text, claim_preview_text, sent_claim_of
from app.domains.payments.service.orders import reshare_order
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.time import format_date_time
from app.shared.wording import CANCEL_SIGNUP_COPY

if TYPE_CHECKING:
    from app.domains.events.types import (
        ClaimBack,
        DayCancelOutcome,
        DayTiming,
        EventCancelOutcome,
        EventRow,
        Refund,
        RegistrationCancelOutcome,
        RegistrationRow,
        RemovedOutcome,
        SignupDayCancelOutcome,
    )


async def cancel_registration(t: Db, registration_id: str) -> RegistrationCancelOutcome:
    locked = await lock_registration(t, registration_id)
    event, reg = locked["event"], locked["reg"]
    span = await event_span(t, event["id"])
    terms = cancel_terms_for(reg, event, span["firstStartsAt"] if span else None)
    if terms is None:
        raise fail.conflict("This sign-up can’t be cancelled any more. Ask the organizer.", {"reason": "not_cancellable"})
    effects = no_effects()
    claim = sent_claim_of(reg)
    claim_back: ClaimBack = {"claim": claim, "backCents": terms["claimBackCents"], "rule": "policy"}
    refunded = await refund_up_to(t, registration_id, terms["refundCents"], effects, terms["refundCents"] > 0 and terms["refundCents"] >= reg["paidCents"])
    payment_status = status_after_closing(reg, refunded["cents"])
    checkouts = await cancel_pending_checkouts(t, registration_id)
    if checkouts:
        effects["checkouts"] = checkouts
    await owes_back(t, reg, terms["outsideBackCents"], claim, terms["claimBackCents"], "Cancelled")
    await t.query(repo.cancel_reg_update(CLEAR_CLAIM), [registration_id, payment_status])
    order_row = await maybe_one(t, HELD_ORDER, [registration_id])
    await reshare_order(t, order_row["orderId"] if order_row else None)
    await on_entry_closing(t, registration_id)
    who = await maybe_one(t, repo.CANCEL_PAYER, [registration_id])
    who = who or {"payer": reg["playerName"], "you": False}
    card_back = format_money(refunded["backCents"]) if refunded["backCents"] > 0 else None
    if reg["status"] == "confirmed":
        coach_title = text.fill(
            CANCEL_SIGNUP_COPY["coachTitleSelf"] if who["you"] else CANCEL_SIGNUP_COPY["coachTitle"],
            payer=who["payer"],
            kid=first_name(reg["playerName"]),
            title=event["title"],
        )
        if claim:
            coach_body = text.trim(claim_coach_text(first_name(who["payer"]), claim, terms["claimBackCents"]))
        elif card_back:
            coach_body = text.fill(CANCEL_SIGNUP_COPY["coachCard"], amount=card_back, payer=first_name(who["payer"]))
        else:
            coach_body = ""
        await notify_hosts(
            t,
            event,
            "payment.claim_check" if claim else "event.signup_cancelled",
            coach_title,
            coach_body,
            dedupe=f"event.signup_cancelled:{registration_id}",
            link="/money#claim-checks" if claim else None,
        )
        await notify_booker(
            t,
            reg,
            "event.signup_cancelled",
            text.fill(CANCEL_SIGNUP_COPY["familyTitle"], whose="your" if who["you"] else f"{first_name(reg['playerName'])}’s", title=event["title"]),
            text.fill(CANCEL_SIGNUP_COPY["familyCard"], amount=card_back) if card_back else terms["summary"],
            f"event.signup_cancelled:{registration_id}:family",
        )
    await money_back_on_close(
        t, event, reg, terms["outsideBackCents"], claim_back, f"{reg['playerName']} cancelled.", f"{registration_id}:cancel", reg["status"] == "confirmed"
    )
    await promote_event_waitlist(t, event)
    return {"reg": await get_registration(t, registration_id), "summary": terms["summary"], "effects": effects}


async def remove_registration(t: Db, registration_id: str, refund: Refund, by_user_id: str) -> RemovedOutcome:
    return await withdrawal_days.remove_registration(t, registration_id, refund, by_user_id)


async def withdraw_registration(t: Db, registration_id: str, by_user_id: str, reason: str | None) -> RegistrationRow:
    return await withdrawal_days.withdraw_registration(t, registration_id, by_user_id, reason)


async def cancel_event_day(t: Db, event: EventRow, day_id: str, reason: str | None) -> DayCancelOutcome:
    return await withdrawal_days.cancel_event_day(t, event, day_id, reason)


async def cancel_signup_day(t: Db, reg_id: str, day_id: str) -> SignupDayCancelOutcome:
    locked = await lock_registration(t, reg_id)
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
    remaining = [d for d in reg["dayIds"] if d != day_id]
    day_label = format_date_time(day["startsAt"], event["timezone"], {"hour": None, "minute": None})
    if not remaining:
        return await _cancel_last_day(t, event, reg, reg_id, day_id, day_label)
    return await _cancel_one_day(t, event, reg, reg_id, day, day_id, day_label, remaining)


async def _cancel_last_day(t: Db, event: EventRow, reg: RegistrationRow, reg_id: str, day_id: str, day_label: str) -> SignupDayCancelOutcome:
    span = await event_span(t, event["id"])
    terms = cancel_terms_for(reg, event, span["firstStartsAt"] if span else None)
    done = await cancel_registration(t, reg_id)
    after = await get_registration(t, reg_id)
    after_price = after["priceCents"] if after else reg["priceCents"]
    return {
        "dayId": day_id,
        "dayLabel": day_label,
        "shareCents": reg["priceCents"],
        "feeKeptCents": max(0, reg["priceCents"] - (terms["refundCents"] if terms else 0)),
        "refundedCents": terms["refundCents"] if terms else 0,
        "priceAfterCents": after_price,
        "remainingDays": 0,
        "wholeCancelled": True,
        "rule": "Last remaining day: the whole sign-up is cancelled.",
        "refundLine": terms["summary"] if terms else done["summary"],
        "summary": done["summary"],
        "effects": done["effects"],
    }


async def _cancel_one_day(
    t: Db,
    event: EventRow,
    reg: RegistrationRow,
    reg_id: str,
    day: DayTiming,
    day_id: str,
    day_label: str,
    remaining: list[str],
) -> SignupDayCancelOutcome:
    scheduled = await t.query(repo.SCHEDULED_DAYS, [event["id"]])
    active = max(1, len([d for d in scheduled if d["id"] in reg["dayIds"]]))
    share = round_half_up(reg["priceCents"] / active)
    pct = refund_pct_for(event, day["startsAt"])
    day_refund = round_half_up(share * pct / 100)
    fee_kept = share - day_refund
    effects = no_effects()
    settled = await settle_to_price(t, reg, max(0, reg["priceCents"] - share + fee_kept), effects)
    claim = sent_claim_of(reg)
    claim_back = claim_back_for(claim, pct)
    organizer = event["creatorName"]
    await t.query(repo.SET_DAY_IDS, [reg_id, remaining])
    after = await get_registration(t, reg_id)
    after_price = after["priceCents"] if after else reg["priceCents"]
    if settled["refundedCents"]:
        money = f" {format_money(settled['refundedCents'])} is on its way back to you."
    elif reg["status"] in ("held", "offered"):
        money = f" The price is now {format_money(after_price)}."
    elif fee_kept:
        money = f" Late cancellation: {format_money(fee_kept)} kept."
    elif not settled["outsideBackCents"] and not claim_back:
        money = f" You now pay {format_money(share)} less."
    else:
        money = ""
    preview = f" {claim_preview_text(organizer, claim, claim_back)}" if claim and claim_back else ""
    money += f"{ask_back(event, settled['outsideBackCents'], reg.get('payMethod'))}{preview}"
    rule = "Free cancellation." if pct >= 100 else f"Late cancellation: {format_money(fee_kept)} kept ({100 - pct}% of the day’s share)."
    refund_line = f"{format_money(settled['refundedCents'])} back to your card." if settled["refundedCents"] else text.trim(money)
    await owes_back(t, reg, settled["outsideBackCents"], claim, claim_back, f"{day_label} cancelled")
    await notify_hosts(
        t,
        event,
        "event.signup_cancelled",
        f"{reg['playerName']} cancelled {day_label} ({event['title']})",
        f"{day_label}: {reg['playerName']} cancelled one camp day.{money}",
        link=f"/events/{event['id']}?tab=signups",
        dedupe=f"event.signup_day_cancelled:{reg_id}:{day_id}",
    )
    await notify_booker(
        t,
        reg,
        "event.day_cancelled",
        f"{event['title']}: {day_label} is cancelled",
        f"{reg['playerName']} · {day_label}.{money}",
        f"event.signup_day_cancelled:{reg_id}:{day_id}:family",
    )
    return {
        "dayId": day_id,
        "dayLabel": day_label,
        "shareCents": share,
        "feeKeptCents": fee_kept,
        "refundedCents": settled["refundedCents"],
        "priceAfterCents": after_price,
        "remainingDays": len(remaining),
        "wholeCancelled": False,
        "rule": rule,
        "refundLine": refund_line,
        "summary": f"{day_label} cancelled.{money}",
        "effects": effects,
    }


async def cancel_whole_event(t: Db, event: EventRow, reason: str | None) -> EventCancelOutcome:
    return await withdrawal_days.cancel_whole_event(t, event, reason)
