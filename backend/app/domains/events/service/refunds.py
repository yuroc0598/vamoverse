from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Literal

from app.core import clock
from app.core.db import Db, maybe_one
from app.core.numbers import round_half_up
from app.domains.events.repo.refunds import MONEY_BACK_PAYER, REFUNDABLE_PAYMENTS, SETTLE_PRICE, close_refund_update
from app.domains.events.service.events import event_span, get_event_row
from app.domains.events.service.pairing import on_entry_closing
from app.domains.events.service.registration_records import cancel_pending_checkouts, get_registration
from app.domains.notifications.service.outbox import enqueue
from app.domains.payments.service.core import request_refund
from app.domains.payments.service.direct import (
    CLEAR_CLAIM,
    ask_back_text,
    claim_coach_text,
    claim_left,
    claim_preview_text,
    clear_claim_if_settled,
    paid_by_card_too_text,
    sent_claim_of,
)
from app.domains.payments.service.refunds_due import add_refund_due, paid_you_text
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.pay_methods import direct_method_or_cash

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
        RefundMade,
        RefundOptions,
        RegistrationClosing,
        RegistrationRow,
        Settled,
    )
    from app.domains.payments.types import RefundTarget, SentClaim
    from app.domains.settlement.types import Effects
    from app.shared.types import DirectMethod


async def refund_up_to(t: Db, reg_id: str, cents: int, effects: Effects, with_fee: bool) -> RefundMade:
    if cents <= 0:
        return {"cents": 0, "backCents": 0}
    payments = await t.query(REFUNDABLE_PAYMENTS, [reg_id])
    left = cents
    back_cents = 0
    for payment in payments:
        if left <= 0:
            break
        amount = min(left, payment["refundable"])
        back_cents += await request_refund(t, payment["id"], amount, {"withFee": with_fee})
        effects["refunds"].append(payment["id"])
        left -= amount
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


def direct_method_of(reg: RegistrationRow, claim: SentClaim | None) -> DirectMethod:
    if claim is not None:
        return direct_method_or_cash(claim["method"])
    pay_method = reg["payMethod"]
    return pay_method if pay_method in ("venmo", "zelle") else "cash"


async def owes_back(t: Db, reg: RegistrationRow, outside_cents: int, claim: SentClaim | None, claim_cents: int, reason: str) -> None:
    target: RefundTarget = {"registrationId": reg["id"]}
    await add_refund_due(t, provider_id=reg["providerId"], target=target, cents=outside_cents, method=direct_method_of(reg, None), reason=reason)
    if claim:
        await add_refund_due(
            t,
            provider_id=reg["providerId"],
            target=target,
            cents=claim_cents,
            method=direct_method_or_cash(claim["method"]),
            reason=reason,
            from_claim=True,
            claim=claim,
        )


async def settle_to_price(t: Db, reg: RegistrationRow, new_price: int, effects: Effects) -> Settled:
    excess = 0 if reg["paymentStatus"] == "waived" else reg["paidCents"] + reg["paidExternalCents"] - new_price
    refund = await refund_up_to(t, reg["id"], min(excess, reg["paidCents"]), effects, True)
    refunded_cents = refund["backCents"]
    outside_back_cents = max(0, min(reg["paidExternalCents"], excess - refund["cents"]))
    state = money_state(reg, new_price, refund["cents"], paid_external_cents=reg["paidExternalCents"] - outside_back_cents)
    owed = state["balance"] if reg["status"] == "confirmed" else 0
    effects["checkouts"] = [*(effects.get("checkouts") or []), *await cancel_pending_checkouts(t, reg["id"])]
    await t.query(SETTLE_PRICE, [reg["id"], new_price, state["paymentStatus"], owed if owed > 0 else None, outside_back_cents])
    await reconcile_registration_claim(t, reg["id"])
    return {"refundedCents": refunded_cents, "balanceDueCents": owed, "outsideBackCents": outside_back_cents}


def ask_back(event: EventRow, cents: int, method: str | None = None) -> str:
    return ask_back_text(event["creatorName"], cents, method)


def registration_owed(reg: RefundBasis) -> int:
    if reg["status"] == "confirmed" and reg["paymentStatus"] in ("due", "failed"):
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


def refund_pct_for(event: EventRow, first_starts_at: datetime | None, now: int | None = None) -> int:
    if now is None:
        now = clock.ms(clock.business_now())
    if first_starts_at is None:
        return 100
    return 100 if (clock.ms(first_starts_at) - now) / 86400000 >= event["refundFullDaysBefore"] else event["lateRefundPct"]


def claim_back_for(claim: SentClaim | None, pct_back: int) -> int:
    return round_half_up(claim_left(claim) * pct_back / 100) if claim else 0


def claim_back_at(claim: SentClaim | None, pct_back: int, rule: Literal["none", "policy"] = "policy") -> ClaimBack:
    return {"claim": claim, "backCents": claim_back_for(claim, pct_back), "rule": rule}


async def money_back_on_close(
    t: Db, event: EventRow, reg: RegistrationRow, outside: int, c: ClaimBack, why: str, dedupe: str, skip_claim_notice: bool = False
) -> str:
    await tell_organizer_to_pay_back(t, event, reg, outside, why, f"event.money_back:{dedupe}")
    if c["claim"] and not skip_claim_notice:
        payer_row = await maybe_one(t, MONEY_BACK_PAYER, [reg["id"]])
        payer = payer_row["name"] if payer_row and payer_row["name"] is not None else reg["playerName"]
        await enqueue(
            t,
            {
                "userId": event["creatorUserId"],
                "kind": "payment.claim_check",
                "title": f"{payer} says they paid you",
                "body": f"{event['title']}: {why}{claim_coach_text(first_name(payer), c['claim'], c['backCents'], c['rule'])}",
                "link": "/money#claim-checks",
                "dedupeKey": f"payment.claim_check:{dedupe}",
            },
        )
    return f"{ask_back(event, outside, reg.get('payMethod'))}{' ' + claim_preview_text(event['creatorName'], c['claim'], c['backCents']) if c['claim'] else ''}"


async def tell_organizer_to_pay_back(t: Db, event: EventRow, reg: RegistrationRow, cents: int, why: str, dedupe: str) -> None:
    if cents <= 0:
        return
    await enqueue(
        t,
        {
            "userId": event["creatorUserId"],
            "kind": "event.money_back",
            "title": f"Send {reg['playerName']} {format_money(cents)} back",
            "body": f"{event['title']}: {why} {paid_you_text(reg['playerName'], reg.get('payMethod'))}. Send them {format_money(cents)} back.",
            "link": f"/events/{event['id']}?tab=signups",
            "dedupeKey": dedupe,
        },
    )


def cancel_terms_for(
    reg: RefundBasis, event: EventRow, first_starts_at: datetime | None, now: int | None = None, *, as_confirmed: bool = False
) -> CancelTermsFull | None:
    if now is None:
        now = clock.ms(clock.business_now())
    base = base_cancel_terms(reg, event, first_starts_at, now, as_confirmed=as_confirmed)
    if base is None:
        return None
    status = "confirmed" if as_confirmed else reg["status"]
    claim = sent_claim_of(reg) if status == "confirmed" and reg["sentAt"] else None
    if claim is None:
        return {"outsideBackCents": base["outsideBackCents"], "claimBackCents": 0, "refundCents": base["refundCents"], "summary": base["summary"]}
    back = claim_back_for(claim, refund_pct_for(event, first_starts_at, now))
    line = claim_preview_text(event["creatorName"], claim, back)
    summary = line if base["summary"] == "Cancel for free." else f"{base['summary']} {line}"
    return {"outsideBackCents": base["outsideBackCents"], "claimBackCents": back, "refundCents": base["refundCents"], "summary": summary}


def base_cancel_terms(reg: RefundBasis, event: EventRow, first_starts_at: datetime | None, now: int, *, as_confirmed: bool = False) -> CancelTerms | None:
    status = "confirmed" if as_confirmed else reg["status"]
    if status not in ("held", "confirmed", "waitlisted", "offered"):
        return None
    if first_starts_at is None or clock.ms(first_starts_at) <= now:
        return None
    outside = reg["paidExternalCents"]
    if status != "confirmed" or reg["paidCents"] + outside <= 0:
        return {"refundCents": 0, "outsideBackCents": 0, "summary": "Leave the waitlist, free." if reg.get("status") == "waitlisted" else "Cancel for free."}
    days_before = (clock.ms(first_starts_at) - now) / 86400000
    kept_fee = "" if reg["paidCents"] <= 0 else " The card fee isn’t given back."
    if days_before >= event["refundFullDaysBefore"] or event["lateRefundPct"] >= 100:
        card = f"Full refund: {format_money(reg['paidCents'] + (reg.get('feeLeftCents') or 0))} back to your card." if reg["paidCents"] > 0 else "Full refund."
        return {"refundCents": reg["paidCents"], "outsideBackCents": outside, "summary": f"{card}{ask_back(event, outside, reg.get('payMethod'))}"}
    refund = round_half_up(reg["paidCents"] * event["lateRefundPct"] / 100)
    outside_back = round_half_up(outside * event["lateRefundPct"] / 100)
    if not refund and not outside_back:
        return {"refundCents": 0, "outsideBackCents": 0, "summary": "Late cancellation: no refund."}
    card = f" {format_money(refund)} back ({event['lateRefundPct']}%).{kept_fee}" if refund else f" {event['lateRefundPct']}% back."
    return {
        "refundCents": refund,
        "outsideBackCents": outside_back,
        "summary": f"Late cancellation:{card}{ask_back(event, outside_back, reg.get('payMethod'))}",
    }


async def close_with_refund(t: Db, closing: RegistrationClosing, refund: Refund, why: str, dedupe: str, effects: Effects, reason: str) -> ClosedRefund:
    event, reg, by_user_id = closing.event, closing.reg, closing.by_user_id
    span = await event_span(t, event["id"])
    first = span["firstStartsAt"] if span else None
    policy_terms = cancel_terms_for(reg, event, first, as_confirmed=True)
    if refund == "policy" and refund_pct_for(event, first) >= 100:
        refund = "full"
    if refund == "full":
        amount = reg["paidCents"]
        outside = reg["paidExternalCents"]
    elif refund == "policy" and policy_terms:
        amount = policy_terms["refundCents"]
        outside = policy_terms["outsideBackCents"]
    else:
        amount = 0
        outside = 0
    claim = sent_claim_of(reg)
    refunded = await refund_up_to(t, reg["id"], amount, effects, refund == "full")
    payment_status = status_after_closing(reg, refunded["cents"])
    effects["checkouts"] = [*(effects.get("checkouts") or []), *await cancel_pending_checkouts(t, reg["id"])]
    if refund == "full":
        claim_back = claim_back_at(claim, 100)
    elif refund == "policy":
        claim_back: ClaimBack = {"claim": claim, "backCents": policy_terms["claimBackCents"] if policy_terms else 0, "rule": "policy"}
    else:
        claim_back = claim_back_at(claim, 0, "none")
    await owes_back(t, reg, outside, claim, claim_back["backCents"], reason)
    await t.query(close_refund_update(CLEAR_CLAIM), [reg["id"], payment_status, by_user_id])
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
    full_direct = reg["paidExternalCents"] + claim_back_for(claim, 100)
    if reg["paidCents"] + full_direct <= 0:
        return None
    pay_method = reg["payMethod"]
    method = claim["method"] if claim else (pay_method if pay_method in ("venmo", "zelle") else "cash")
    terms = cancel_terms_for(reg, event, first_starts_at, as_confirmed=True)
    policy_direct = (terms["outsideBackCents"] if terms else 0) + (terms["claimBackCents"] if terms else 0)
    pct = refund_pct_for(event, first_starts_at)
    return {
        "full": f"Full refund: {back_words(reg['paidCents'] + reg['feeLeftCents'], full_direct, method)}",
        "policy": None if pct >= 100 else f"Per policy ({pct}%): {back_words(terms['refundCents'] if terms else 0, policy_direct, method)}",
        "none": "No refund",
    }
