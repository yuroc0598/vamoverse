from __future__ import annotations

from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Literal

from app.core import clock, text
from app.core.db import Db, maybe_one
from app.core.numbers import round_half_up
from app.domains.events.repo import parts as parts_repo
from app.domains.events.repo.refunds import (
    REFUND_FIRST_DAY,
    REFUND_FIRST_UPDATE,
    REFUNDABLE_PAYMENTS,
    REG_SCHEDULED_DAY_STARTS,
    SETTLE_PRICE,
    close_refund_update,
)
from app.domains.events.repo.withdrawals import DAY_SENT_BACK_BUMP
from app.domains.events.service import spot_fees as spot_fees_svc
from app.domains.events.service.events import event_span, get_event_row
from app.domains.events.service.money_back import ask_back, goes_back, money_back_on_close, owes_back, question_at_closing
from app.domains.events.service.pairing import on_entry_closing
from app.domains.events.service.registration_records import cancel_pending_checkouts, get_registration
from app.domains.notifications.service.outbox import enqueue
from app.domains.payments.service.core import request_refund
from app.domains.payments.service.direct import (
    claim_frees,
    claim_preview_text,
    clear_claim_if_settled,
    paid_by_card_too_text,
    sent_claim_of,
)
from app.domains.payments.service.orders import reshare_order
from app.shared.format import format_money
from app.shared.time import format_date_time
from app.shared.wording import CANCEL_RULE_COPY

if TYPE_CHECKING:
    from app.domains.events.types import (
        CancelTerms,
        CancelTermsFull,
        ClaimBack,
        ClosedRefund,
        DirectRefund,
        EventRow,
        MoneyState,
        Refund,
        RefundBasis,
        RefundFirstDay,
        RefundMade,
        RefundOptions,
        RegistrationClosing,
        RegistrationRow,
        Settled,
    )
    from app.domains.payments.types import CountedClaim, SentClaim
    from app.domains.payments.types import RefundOptions as PaymentRefundOptions
    from app.domains.settlement.types import Effects


async def refund_up_to(
    t: Db, reg_id: str, cents: int, effects: Effects, with_fee: bool, fee_cents: int | None = None, *, day_id: str | None = None
) -> RefundMade:
    if cents <= 0:
        return {"cents": 0, "backCents": 0}
    payments = await t.query(REFUNDABLE_PAYMENTS, [reg_id])
    left = cents
    fee_left = fee_cents
    back_cents = 0
    for payment in payments:
        if left <= 0:
            break
        take = min(left, payment["refundable"])
        amount = payment["amountCents"] if with_fee and take >= payment["refundable"] else take
        fee = None
        if fee_left is not None:
            fee = max(0, min(fee_left, payment["feeLeft"]))
            fee_left = max(0, fee_left - fee)
        opts: PaymentRefundOptions = {"withFee": with_fee}
        if fee is not None:
            opts["feeCents"] = fee
        if day_id is not None:
            opts["dayId"] = day_id
        back_cents += await request_refund(t, payment["id"], amount, opts)
        effects["refunds"].append(payment["id"])
        left -= take
    return {"cents": cents - left, "backCents": back_cents}


def status_after_closing(reg: RefundBasis, refunded: int) -> str:
    if refunded > 0 and refunded >= reg["paidCents"]:
        return "refunded"
    if reg["paymentStatus"] == "due" or reg["paymentStatus"] == "failed":
        return "paid" if reg["paidCents"] - refunded > 0 else "none"
    return reg["paymentStatus"]


def money_state(reg: RefundBasis, price: int, refunded: int = 0, *, payment_status: str | None = None, paid_external_cents: int | None = None) -> MoneyState:
    status = payment_status if payment_status is not None else reg["paymentStatus"]
    outside = paid_external_cents if paid_external_cents is not None else reg["paidExternalCents"]
    if status == "waived":
        return {"paymentStatus": "waived", "balance": 0}
    if status == "none" and price == 0:
        return {"paymentStatus": "none", "balance": 0}
    card = reg["paidCents"] - refunded
    balance = max(0, price - card - outside)
    if balance > 0:
        return {"paymentStatus": "failed" if status == "failed" else "due", "balance": balance}
    if card > 0:
        return {"paymentStatus": "paid", "balance": 0}
    if outside > 0:
        return {"paymentStatus": "paid_external", "balance": 0}
    return {"paymentStatus": "waived" if price == 0 else status, "balance": 0}


async def settle_to_price(
    t: Db, reg: RegistrationRow, new_price: int, effects: Effects, *, with_fee: bool = True, fee_cents: int | None = None, day_id: str | None = None
) -> Settled:
    excess = 0 if reg["paymentStatus"] == "waived" else reg["paidCents"] + reg["inHandCents"] - new_price
    refund = await refund_up_to(t, reg["id"], min(excess, reg["paidCents"]), effects, with_fee, fee_cents, day_id=day_id)
    outside_back_cents = max(0, min(reg["inHandCents"], excess - refund["cents"]))
    state = money_state(reg, new_price, refund["cents"], paid_external_cents=reg["paidExternalCents"] - outside_back_cents)
    owed = state["balance"] if reg["status"] == "confirmed" else 0
    effects["checkouts"] = [*(effects.get("checkouts") or []), *await cancel_pending_checkouts(t, reg["id"])]
    await t.query(SETTLE_PRICE, [reg["id"], new_price, state["paymentStatus"], owed if owed > 0 else None, outside_back_cents])
    if reg["status"] == "held":
        await reshare_order(t, reg.get("orderId"))
    return {"refundedCents": refund["backCents"], "balanceDueCents": owed, "outsideBackCents": outside_back_cents}


async def day_share_cents(t: Db, reg: RegistrationRow, active_days: int) -> int:
    if reg["perDayCents"] is not None:
        return reg["perDayCents"]
    kept = sum(row["kept"] for row in await t.query(parts_repo.KEPT_FOR_REG, [reg["id"]]))
    return round_half_up(max(0, reg["priceCents"] - kept) / max(1, active_days))


def registration_owed(reg: RefundBasis) -> int:
    if reg["status"] in ("confirmed", "late_cancelled") and reg["paymentStatus"] in ("due", "failed"):
        balance = reg["balanceDueCents"]
        return balance if balance is not None else reg["priceCents"]
    return 0


async def reconcile_registration_claim(t: Db, registration_id: str, *, by_card: bool | None = None) -> None:
    reg = await get_registration(t, registration_id)
    if reg is None:
        return
    owed = registration_owed(reg)
    if by_card:

        async def on_cleared(claim: SentClaim) -> None:
            event = await get_event_row(t, reg["eventId"])
            assert event is not None
            cleared = paid_by_card_too_text(reg["playerName"], claim)
            await enqueue(
                t,
                {
                    "userId": event["creatorUserId"],
                    "kind": "payment.claim_cleared",
                    "title": cleared["title"],
                    "body": cleared["body"],
                    "link": f"/events/{event['id']}?tab=signups",
                    "dedupeKey": f"payment.claim_cleared:{registration_id}:{clock.ms(claim['at'])}",
                },
            )

        await clear_claim_if_settled(t, "event_registrations", registration_id, owed, on_cleared)
    else:
        await clear_claim_if_settled(t, "event_registrations", registration_id, owed)


async def refund_first_day(t: Db, reg: RegistrationRow, moving: tuple[str, datetime] | None = None) -> RefundFirstDay | None:
    day_id, to = moving or (None, None)
    return await maybe_one(t, REFUND_FIRST_DAY, [reg["id"], reg.get("refundFirstDayId"), reg["dayIds"] or [], day_id, to])


async def refund_first_starts_at(t: Db, event: EventRow, reg: RegistrationRow, moving: tuple[str, datetime] | None = None) -> datetime | None:
    first = await refund_first_day(t, reg, moving)
    if first is not None:
        return first["startsAt"]
    span = await event_span(t, event["id"])
    return span["firstStartsAt"] if span else None


async def advance_refund_first_day(t: Db, event_id: str, reg_id: str, off_day_id: str) -> str | None:
    reg = await get_registration(t, reg_id)
    if reg is None:
        return None
    days = await t.query(REG_SCHEDULED_DAY_STARTS, [event_id, reg["dayIds"]])
    current = reg.get("refundFirstDayId") or (days[0]["id"] if days else None)
    if current != off_day_id:
        return current
    following = next((d["id"] for d in days if d["id"] != off_day_id), None)
    await t.query(REFUND_FIRST_UPDATE, [reg_id, following])
    return following


def refund_settings_for(event: EventRow, reg: RefundBasis | None) -> tuple[int, int]:
    if reg is not None:
        full = reg.get("refundFullDaysBefore")
        pct = reg.get("refundLatePct")
        if isinstance(full, int) and isinstance(pct, int):
            return (full, pct)
    return (event["refundFullDaysBefore"], event["lateRefundPct"])


def refund_pct_for(event: EventRow, first_starts_at: datetime | None, now: int | None = None, *, reg: RefundBasis | None = None) -> int:
    if now is None:
        now = clock.ms(clock.business_now())
    if first_starts_at is None:
        return 100
    if clock.ms(first_starts_at) <= now:
        return 0
    full_days, late_pct = refund_settings_for(event, reg)
    return 100 if (clock.ms(first_starts_at) - now) / 86400000 >= full_days else late_pct


def claim_back_for(claim: CountedClaim | None, pct_back: int) -> int:
    return claim_frees(claim, 0, pct_back)


def claim_back_at(claim: CountedClaim | None, pct_back: int, rule: Literal["none", "policy"] = "policy") -> ClaimBack:
    return {"claim": claim, "backCents": claim_back_for(claim, pct_back), "rule": rule}


def cancel_terms_for(
    reg: RefundBasis,
    event: EventRow,
    first_starts_at: datetime | None,
    now: int | None = None,
    *,
    as_confirmed: bool = False,
    late_fee: int | None = None,
) -> CancelTermsFull | None:
    if now is None:
        now = clock.ms(clock.business_now())
    base = base_cancel_terms(reg, event, first_starts_at, now, as_confirmed=as_confirmed, late_fee=late_fee)
    if base is None:
        return None
    status = "confirmed" if as_confirmed else reg["status"]
    claim = sent_claim_of(reg) if status == "confirmed" and reg["sentAt"] else None
    full_days, late_pct = refund_settings_for(event, reg)
    free_until = first_starts_at - timedelta(days=full_days) if first_starts_at is not None and late_pct < 100 else None
    if claim is None:
        return {
            "outsideBackCents": base["outsideBackCents"],
            "claimBackCents": 0,
            "refundCents": base["refundCents"],
            "summary": base["summary"],
            "rule": base["rule"],
            "freeUntil": free_until,
            "lateRefundPct": late_pct,
        }
    back = goes_back(reg, refund_pct_for(event, first_starts_at, now, reg=reg), late_fee)[2]
    line = claim_preview_text(event["creatorName"], claim, back)
    summary = line if base["summary"] == "Cancel for free." else f"{base['summary']} {line}"
    return {
        "outsideBackCents": base["outsideBackCents"],
        "claimBackCents": back,
        "refundCents": base["refundCents"],
        "summary": summary,
        "rule": base["rule"],
        "freeUntil": free_until,
        "lateRefundPct": late_pct,
    }


def base_cancel_terms(
    reg: RefundBasis, event: EventRow, first_starts_at: datetime | None, now: int, *, as_confirmed: bool = False, late_fee: int | None = None
) -> CancelTerms | None:
    status = "confirmed" if as_confirmed else reg["status"]
    if status not in ("held", "confirmed", "waitlisted", "offered"):
        return None
    if first_starts_at is None:
        return None
    if clock.ms(first_starts_at) <= now and (late_fee is None or not any(goes_back(reg, 0, late_fee))):
        return {
            "refundCents": 0,
            "outsideBackCents": 0,
            "summary": "The first day has started: nothing comes back.",
            "rule": CANCEL_RULE_COPY["nothingDue"],
        }
    outside = reg["inHandCents"]
    if status != "confirmed" or reg["paidCents"] + outside <= 0:
        return {
            "refundCents": 0,
            "outsideBackCents": 0,
            "summary": "Leave the waitlist, free." if reg.get("status") == "waitlisted" else "Cancel for free.",
            "rule": CANCEL_RULE_COPY["withdrawFree"] if reg.get("status") == "waitlisted" else CANCEL_RULE_COPY["free"],
        }
    days_before = (clock.ms(first_starts_at) - now) / 86400000
    kept_fee = "" if reg["paidCents"] <= 0 else " The card fee isn’t given back."
    full_days, late_pct = refund_settings_for(event, reg)
    if (days_before >= full_days or late_pct >= 100) and not (late_fee or reg.get("keptFeeCents")):
        card = f"Full refund: {format_money(reg['paidCents'] + (reg.get('feeLeftCents') or 0))} back to your card." if reg["paidCents"] > 0 else "Full refund."
        if late_pct >= 100:
            rule = CANCEL_RULE_COPY["free"]
        else:
            when = format_date_time(first_starts_at - timedelta(days=full_days), event["timezone"])
            rule = text.fill(CANCEL_RULE_COPY["freeUntil"], when=when)
        return {
            "refundCents": reg["paidCents"],
            "outsideBackCents": outside,
            "summary": f"{card}{ask_back(event, outside, reg.get('payMethod'))}",
            "rule": rule,
        }
    refund, outside_back, _ = goes_back(reg, refund_pct_for(event, first_starts_at, now, reg=reg), late_fee)
    share = f" ({late_pct}%)" if reg["paidCents"] and refund == round_half_up(reg["paidCents"] * late_pct / 100) else ""
    part = f" {late_pct}% back." if not reg["paidCents"] and outside_back == round_half_up(outside * late_pct / 100) else ""
    kept = max(0, reg["paidCents"] - refund) + max(0, outside - outside_back)
    late_rule = f"Cancelling now keeps {format_money(kept)}." if kept else CANCEL_RULE_COPY["nothingDue"]
    if not refund and not outside_back:
        return {"refundCents": 0, "outsideBackCents": 0, "summary": "Late cancellation: no refund.", "rule": late_rule}
    card = f" {format_money(refund)} back{share}.{kept_fee}" if refund else part
    how = "Late cancellation:" if kept > (reg.get("keptFeeCents") or 0) else "Free cancellation:"
    return {
        "refundCents": refund,
        "outsideBackCents": outside_back,
        "summary": f"{how}{card}{ask_back(event, outside_back, reg.get('payMethod'))}",
        "rule": late_rule,
    }


async def close_with_refund(t: Db, closing: RegistrationClosing, refund: Refund, why: str, dedupe: str, effects: Effects, reason: str) -> ClosedRefund:
    event, reg, by_user_id = closing.event, closing.reg, closing.by_user_id
    first = await refund_first_starts_at(t, event, reg)
    policy_terms = cancel_terms_for(reg, event, first, as_confirmed=True)
    asked, pct = refund, refund_pct_for(event, first, reg=reg)
    refund = "full" if asked == "policy" and pct >= 100 else asked
    if refund == "full":
        amount = reg["paidCents"]
        outside = reg["inHandCents"]
    elif refund == "policy" and policy_terms:
        amount = policy_terms["refundCents"]
        outside = policy_terms["outsideBackCents"]
    else:
        amount = outside = 0
    claim = sent_claim_of(reg)
    whole_fee = await spot_fees_svc.whole_fee_left(t, reg["id"]) if refund == "full" else None
    refunded = await refund_up_to(t, reg["id"], amount, effects, refund == "full", whole_fee)
    payment_status = status_after_closing(reg, refunded["cents"])
    effects["checkouts"] = [*(effects.get("checkouts") or []), *await cancel_pending_checkouts(t, reg["id"])]
    if refund == "full":
        claim_back = claim_back_at(claim, 100)
    elif refund == "policy":
        claim_back: ClaimBack = {"claim": claim, "backCents": policy_terms["claimBackCents"] if policy_terms else 0, "rule": "policy"}
    else:
        claim_back = claim_back_at(claim, 0, "none")
    await owes_back(t, reg, outside, claim, claim_back["backCents"], reason)
    await question_at_closing(t, reg, {"full": 100, "policy": pct}.get(refund, 0), asked == "full")
    await t.query(close_refund_update(), [reg["id"], payment_status, by_user_id])
    if claim and claim_back["backCents"]:
        await t.query(DAY_SENT_BACK_BUMP, [reg["id"], claim_back["backCents"]])
    await on_entry_closing(t, reg["id"])
    ask = await money_back_on_close(t, event, reg, outside, claim_back, why, dedupe)
    return {"refundedCents": refunded["backCents"], "baseCents": refunded["cents"], "directBackCents": outside + claim_back["backCents"], "askBack": ask}


DIRECT_BY = {"venmo": "by Venmo", "zelle": "by Zelle", "cash": "in cash"}


def refunds_line(refunded_cents: int, direct: list[DirectRefund]) -> str:
    card = f"Back to cards: {format_money(refunded_cents)}." if refunded_cents else ""
    outside = (
        f"You send back: {', '.join(f'{item["playerName"]} {format_money(item["amountCents"])} {DIRECT_BY[item["method"]]}' for item in direct)}."
        if direct
        else ""
    )
    return " ".join(part for part in (card, outside) if part) or "Nobody gets money back."


BACK_BY = {"venmo": "by Venmo", "zelle": "by Zelle", "cash": "in cash"}


def back_words(card_cents: int, direct_cents: int, method: str) -> str:
    if card_cents and direct_cents:
        return f"{format_money(card_cents)} back to their card + {format_money(direct_cents)} you send back {BACK_BY[method]}"
    if card_cents:
        return f"{format_money(card_cents)} back to their card"
    if direct_cents:
        return f"{format_money(direct_cents)} — you send it back {BACK_BY[method]}"
    return "nothing back"


def refund_options_for(reg: RefundBasis, event: EventRow, first_starts_at: datetime | None) -> RefundOptions | None:
    claim = sent_claim_of(reg)
    full_direct = reg["inHandCents"] + claim_back_for(claim, 100)
    if reg["paidCents"] + full_direct <= 0:
        return None
    pay_method = reg["payMethod"]
    method = claim["method"] if claim else (pay_method if pay_method in ("venmo", "zelle") else "cash")
    terms = cancel_terms_for(reg, event, first_starts_at, as_confirmed=True)
    policy_direct = (terms["outsideBackCents"] if terms else 0) + (terms["claimBackCents"] if terms else 0)
    pct = refund_pct_for(event, first_starts_at, reg=reg)
    return {
        "full": f"Full refund: {back_words(reg['paidCents'] + reg['feeLeftCents'], full_direct, method)}",
        "policy": None if pct >= 100 else f"Per policy ({pct}%): {back_words(terms['refundCents'] if terms else 0, policy_direct, method)}",
        "none": "No refund",
    }
