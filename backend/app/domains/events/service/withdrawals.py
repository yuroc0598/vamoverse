from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock, text
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.core.numbers import round_half_up
from app.domains.events.repo import withdrawals as repo
from app.domains.events.repo.refunds import REFUND_FIRST_UPDATE
from app.domains.events.repo.waitlist import HELD_ORDER
from app.domains.events.service import day_asks as day_asks_svc
from app.domains.events.service import day_remove as day_remove_svc
from app.domains.events.service import spot_fees as spot_fees_svc
from app.domains.events.service import whole_fee as whole_fee_svc
from app.domains.events.service import withdrawal_days
from app.domains.events.service.day_moved import day_move_info
from app.domains.events.service.money_back import ask_back, money_back_on_close, owes_back, question_at_closing
from app.domains.events.service.pairing import on_entry_closing
from app.domains.events.service.quote_snapshots import decline_snapshot, decline_snapshot_reason, snapshot_version
from app.domains.events.service.refunds import (
    advance_refund_first_day,
    cancel_terms_for,
    day_share_cents,
    refund_first_day,
    refund_first_starts_at,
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
from app.domains.events.service.registration_removal import remove_registration as _remove_registration
from app.domains.events.service.views import list_days
from app.domains.events.service.waitlist import promote_event_waitlist
from app.domains.notifications.service.outbox import enqueue
from app.domains.payments.service.direct import CLEAR_CLAIM, claim_coach_text, claim_frees, claim_preview_text, sent_claim_of
from app.domains.payments.service.orders import reshare_order
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.time import format_date_time
from app.shared.wording import CANCEL_SIGNUP_COPY

if TYPE_CHECKING:
    from app.domains.events.types import (
        ClaimBack,
        DayCancelOutcome,
        DeclineInviteDay,
        DeclineInvitePreview,
        Effects,
        EventCancelOutcome,
        EventRow,
        Refund,
        RefundFirstDay,
        RefundMade,
        RegistrationCancelOutcome,
        RegistrationRow,
        RemovedOutcome,
        SignupDayCancelOutcome,
        SignupDayRemoveOutcome,
    )
    from app.domains.payments.types import SentClaim


async def _refund_on_cancel(t: Db, event: EventRow, reg: RegistrationRow, cents: int, effects: Effects, day_id: str | None) -> RefundMade:
    whole = cents >= reg["paidCents"]
    fee = await spot_fees_svc.whole_fee_left(t, reg["id"]) if whole else await whole_fee_svc.free_days_card_fee(t, event, reg)
    return await refund_up_to(t, reg["id"], cents, effects, whole or bool(fee), fee, day_id=day_id)


async def cancel_registration(t: Db, registration_id: str, note: str | None = None, day_id: str | None = None) -> RegistrationCancelOutcome:
    locked = await lock_registration(t, registration_id)
    event, reg = locked["event"], locked["reg"]
    if reg["status"] == "late_cancelled":
        raise fail.conflict("This sign-up is already cancelled.", {"reason": "registration_cancelled"})
    if reg["status"] == "invited" and reg.get("waitlistedAt") is not None:
        raise fail.conflict(f"A spot opened for {first_name(reg['playerName'])}. Sign up or decline it.", {"reason": "spot_opened"})
    first = await refund_first_starts_at(t, event, reg)
    terms = cancel_terms_for(reg, event, first, late_fee=await whole_fee_svc.late_fee_for(t, event, reg))
    if terms is None:
        raise fail.conflict("This sign-up can’t be cancelled any more. Ask the organizer.", {"reason": "not_cancellable"})
    fee_done = await whole_fee_svc.try_fee_close(t, event, reg, registration_id, note)
    if fee_done is not None:
        return fee_done
    effects = no_effects()
    await day_asks_svc.settle_asks(t, effects, event["id"], reg["dayIds"])
    claim = sent_claim_of(reg)
    claim_back: ClaimBack = {"claim": claim, "backCents": terms["claimBackCents"], "rule": "policy"}
    refunded = await _refund_on_cancel(t, event, reg, terms["refundCents"], effects, day_id)
    payment_status = status_after_closing(reg, refunded["cents"])
    checkouts = await cancel_pending_checkouts(t, registration_id)
    if checkouts:
        effects["checkouts"] = checkouts
    await owes_back(t, reg, terms["outsideBackCents"], claim, terms["claimBackCents"], "Cancelled")
    pct = refund_pct_for(event, first, reg=reg)
    await question_at_closing(t, reg, pct, pct >= 100)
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
            text.trim(f"{coach_body} {f'({note})' if note else ''}"),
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
    await whole_fee_svc.record_family_whole_cancel(t, event, reg, registration_id, refunded, terms)
    await promote_event_waitlist(t, event)
    return {
        "reg": await get_registration(t, registration_id),
        "summary": await whole_fee_svc.cancelled_words(t, event, reg, terms, refunded),
        "refundedCents": refunded["backCents"],
        "effects": effects,
        "feeLines": [],
        "feeCents": 0,
        "outsideBackCents": terms["outsideBackCents"],
        "claimBackCents": terms["claimBackCents"],
    }


async def remove_registration(t: Db, registration_id: str, refund: Refund, by_user_id: str) -> RemovedOutcome:
    return await _remove_registration(t, registration_id, refund, by_user_id)


async def remove_signup_day(t: Db, registration_id: str, day_id: str, reason: str | None, by_user_id: str) -> SignupDayRemoveOutcome:
    return await day_remove_svc.remove_signup_day(t, registration_id, day_id, reason, by_user_id)


async def withdraw_registration(t: Db, registration_id: str, by_user_id: str, reason: str | None) -> RegistrationRow:
    return await withdrawal_days.withdraw_registration(t, registration_id, by_user_id, reason)


async def cancel_event_day(t: Db, event: EventRow, day_id: str, reason: str | None) -> DayCancelOutcome:
    return await withdrawal_days.cancel_event_day(t, event, day_id, reason)


async def cancel_signup_day(t: Db, reg_id: str, day_id: str, reason: str | None = None) -> SignupDayCancelOutcome:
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
    scheduled = {d["id"] for d in await list_days(t, event["id"]) if d["status"] == "scheduled"}
    remaining = [d for d in reg["dayIds"] if d != day_id and d in scheduled]
    day_label = format_date_time(day["startsAt"], event["timezone"], {"hour": None, "minute": None})
    if not remaining:
        return await _cancel_last_day(t, event, reg, reg_id, day_id, day_label, reason)
    return await _cancel_one_day(t, event, reg, reg_id, day_id, day_label, remaining, reason)


async def _cancel_last_day(
    t: Db, event: EventRow, reg: RegistrationRow, reg_id: str, day_id: str, day_label: str, reason: str | None
) -> SignupDayCancelOutcome:
    first = await refund_first_starts_at(t, event, reg)
    late_fee = await whole_fee_svc.late_fee_for(t, event, reg)
    terms = cancel_terms_for(reg, event, first, late_fee=late_fee)
    kept = reg.get("keptFeeCents") or 0
    paid_fee = late_fee if late_fee is not None else max(0, reg["priceCents"] - (terms["refundCents"] if terms else 0))
    done = await cancel_registration(t, reg_id, note=reason, day_id=day_id)
    after = await get_registration(t, reg_id)
    after_price = after["priceCents"] if after else reg["priceCents"]
    return {
        "dayId": day_id,
        "dayLabel": day_label,
        "shareCents": max(0, reg["priceCents"] - kept),
        "feeKeptCents": max(0, (done["feeCents"] or (paid_fee if reg["paidCents"] + reg["inHandCents"] > 0 else 0)) - kept),
        "refundedCents": done["refundedCents"],
        "priceAfterCents": after_price,
        "remainingDays": 0,
        "wholeCancelled": True,
        "rule": "Last remaining day: the whole sign-up is cancelled.",
        "refundLine": terms["summary"] if terms else done["summary"],
        "summary": done["summary"],
        "outsideBackCents": done["outsideBackCents"],
        "claimBackCents": done["claimBackCents"],
        "effects": done["effects"],
    }


async def _keep_first_day(t: Db, event: EventRow, reg: RegistrationRow, day_id: str, first_day: RefundFirstDay | None, moved: bool) -> None:
    if first_day is not None and first_day["id"] != reg.get("refundFirstDayId"):
        await t.query(REFUND_FIRST_UPDATE, [reg["id"], first_day["id"]])
    if moved:
        await advance_refund_first_day(t, event["id"], reg["id"], day_id)


async def _cancel_one_day(
    t: Db,
    event: EventRow,
    reg: RegistrationRow,
    reg_id: str,
    day_id: str,
    day_label: str,
    remaining: list[str],
    reason: str | None,
) -> SignupDayCancelOutcome:
    scheduled = await t.query(repo.SCHEDULED_DAYS, [event["id"]])
    active = max(1, len([d for d in scheduled if d["id"] in reg["dayIds"]]))
    share = await day_share_cents(t, reg, active)
    first = await refund_first_starts_at(t, event, reg)
    first_day = await refund_first_day(t, reg)
    moved = bool((await day_move_info(t, day_id, reg_id))["movedByCoach"])
    pct = 100 if moved else refund_pct_for(event, first, reg=reg)
    day_refund = round_half_up(share * pct / 100)
    fee_kept = share - day_refund
    effects = no_effects()
    await day_asks_svc.settle_asks(t, effects, event["id"], [day_id])
    day_fee = await spot_fees_svc.stored_day_fee(t, reg_id, day_id)
    settled = await settle_to_price(t, reg, max(0, reg["priceCents"] - share + fee_kept), effects, with_fee=pct >= 100, fee_cents=day_fee, day_id=day_id)
    claim = sent_claim_of(reg)
    claim_back = claim_frees(claim, settled["balanceDueCents"])
    organizer = event["creatorName"]
    await t.query(repo.SET_DAY_IDS, [reg_id, remaining])
    await whole_fee_svc.record_family_day_cancel(t, reg_id, day_id, fee_kept, settled)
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
    await _keep_first_day(t, event, reg, day_id, first_day, moved)
    await owes_back(t, reg, settled["outsideBackCents"], claim, claim_back, f"{day_label} cancelled", day_id=day_id)
    await _return_claim_excess(t, event, reg, reg_id, day_id, day_label, claim, claim_back)
    await notify_hosts(
        t,
        event,
        "event.signup_cancelled",
        f"{reg['playerName']} cancelled {day_label} ({event['title']})",
        f"{day_label}: {reg['playerName']} cancelled one camp day{f' ({reason})' if reason else ''}.{money}",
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
        "outsideBackCents": settled["outsideBackCents"],
        "claimBackCents": claim_back,
        "effects": effects,
    }


async def _return_claim_excess(
    t: Db, event: EventRow, reg: RegistrationRow, reg_id: str, day_id: str, day_label: str, claim: SentClaim | None, claim_back: int
) -> None:
    if not claim:
        return
    await t.query(repo.DAY_SENT_BACK_BUMP, [reg_id, claim_back])
    if not claim_back:
        return
    await enqueue(
        t,
        {
            "userId": event["creatorUserId"],
            "kind": "payment.refund_directly",
            "title": f"Send {reg['playerName']} money back",
            "body": f"{event['title']}: {reg['playerName']} cancelled {day_label}.{claim_coach_text(reg['playerName'], claim, claim_back)}",
            "link": f"/events/{event['id']}?tab=signups",
            "dedupeKey": f"payment.refund_directly:{day_id}:{reg_id}",
        },
    )


async def cancel_whole_event(t: Db, event: EventRow, reason: str | None) -> EventCancelOutcome:
    return await withdrawal_days.cancel_whole_event(t, event, reason)


async def preview_decline_invite(t: Db, registration_id: str) -> DeclineInvitePreview:
    locked = await lock_registration(t, registration_id)
    event, reg = locked["event"], locked["reg"]
    if reg["status"] != "invited":
        raise fail.conflict("Only a pending invite can be declined.", {"reason": "not_invited"})
    option_days = set(reg["dayIds"])
    days: list[DeclineInviteDay] = [
        {"dayId": d["id"], "dayLabel": format_date_time(d["startsAt"], event["timezone"], {"hour": None, "minute": None}), "startsAt": d["startsAt"]}
        for d in await list_days(t, event["id"])
        if d["id"] in option_days and d["status"] == "scheduled"
    ]
    if len(days) == 1:
        spots = "The spot will be released."
    elif len(days) == 2:
        spots = "Both spots will be released."
    else:
        spots = f"All {len(days)} spots will be released."
    labels = " and ".join(d["dayLabel"] for d in days)
    snapshot = await decline_snapshot(t, event, reg)
    return {
        "registrationId": registration_id,
        "playerName": reg["playerName"],
        "eventTitle": event["title"],
        "days": days,
        "spotsLine": spots,
        "message": f"Decline the invite to {event['title']} for {reg['playerName']}? {labels} will be released.",
        "version": snapshot_version(snapshot),
    }


async def decline_invite(t: Db, registration_id: str, version: str | None = None) -> RegistrationRow:
    locked = await lock_registration(t, registration_id)
    event, reg = locked["event"], locked["reg"]
    if version is not None:
        snapshot = await decline_snapshot(t, event, reg)
        if snapshot_version(snapshot) != version:
            raise fail.conflict(
                "The request changed. Check it again.",
                {"reason": decline_snapshot_reason(snapshot), "declinePreview": await preview_decline_invite(t, registration_id)},
            )
    if reg["status"] != "invited":
        raise fail.conflict("Only a pending invite can be declined.", {"reason": "not_invited"})
    await t.query(repo.DECLINE_INVITE_UPDATE, [registration_id])
    await notify_hosts(
        t,
        event,
        "event.invite_declined",
        f"{reg['playerName']} declined the invite to {event['title']}",
        f"{reg['playerName']} declined. The spot goes to the waitlist first.",
        dedupe=f"event.invite_declined:{registration_id}",
        link=f"/events/{event['id']}?tab=signups",
    )
    await promote_event_waitlist(t, event)
    updated = await get_registration(t, registration_id)
    assert updated is not None
    return updated
