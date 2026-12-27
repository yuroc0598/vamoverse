from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db, maybe_one
from app.core.numbers import round_half_up
from app.domains.events.repo.refunds import MONEY_BACK_PAYER
from app.domains.notifications.service.outbox import enqueue
from app.domains.payments.repo.claim_checks import QUESTION_AT_CLOSING
from app.domains.payments.service.direct import ask_back_text, claim_coach_text, claim_frees, claim_preview_text, sent_claim_of
from app.domains.payments.service.refunds_due import add_refund_due, paid_you_text
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.pay_methods import direct_method_or_cash

if TYPE_CHECKING:
    from app.domains.events.types import CancelTermsFull, ClaimBack, EventRow, RefundBasis, RegistrationRow
    from app.domains.payments.service.orders import BackLineInput
    from app.domains.payments.types import RefundTarget, SentClaim
    from app.shared.types import DirectMethod


def goes_back(reg: RefundBasis, pct: int, late_fee: int | None) -> tuple[int, int, int]:
    claim = sent_claim_of(reg)
    stays = reg.get("keptFeeCents") or 0 if late_fee is None else late_fee
    share = pct if late_fee is None else 100
    card, outside = reg["paidCents"], reg["paidExternalCents"]
    stays_outside, stays_claim = max(0, stays - card), max(0, stays - card - outside)
    return (
        round_half_up(max(0, card - stays) * share / 100),
        max(0, round_half_up(max(0, outside - stays_outside) * share / 100) - (outside - reg["inHandCents"])),
        claim_frees(claim, stays_claim, share),
    )


def back_lines_for(
    *,
    price_part: int,
    fee_part: int,
    outside_back: int,
    pay_method: str | None,
    claim_back: int,
    claim_method: str | None,
    bill_drop: int,
    held_drop: int,
) -> list[BackLineInput]:
    lines: list[BackLineInput] = []
    if price_part or fee_part:
        lines.append({"priceCents": price_part, "cardFeeCents": fee_part, "way": "card", "method": None, "lessons": 0})
    if outside_back:
        lines.append(
            {
                "priceCents": outside_back,
                "cardFeeCents": 0,
                "way": "coach_sends",
                "method": pay_method if pay_method in ("venmo", "zelle") else "cash",
                "lessons": 0,
            }
        )
    if claim_back:
        lines.append(
            {
                "priceCents": claim_back,
                "cardFeeCents": 0,
                "way": "if_arrived",
                "method": direct_method_or_cash(claim_method),
                "lessons": 0,
            }
        )
    if bill_drop:
        lines.append({"priceCents": bill_drop, "cardFeeCents": 0, "way": "off_bill", "method": None, "lessons": 0})
    if held_drop:
        lines.append({"priceCents": held_drop, "cardFeeCents": 0, "way": "not_charged", "method": None, "lessons": 0})
    return lines


def direct_method_of(reg: RegistrationRow, claim: SentClaim | None) -> DirectMethod:
    if claim is not None:
        return direct_method_or_cash(claim["method"])
    pay_method = reg["payMethod"]
    return pay_method if pay_method in ("venmo", "zelle") else "cash"


async def question_at_closing(t: Db, reg: RegistrationRow, pct_back: int, decided: bool) -> None:
    if not reg["sentAt"]:
        await t.query(QUESTION_AT_CLOSING, [reg["id"], pct_back, decided or reg["paidCents"] + reg["paidExternalCents"] > 0])


async def owes_back(t: Db, reg: RegistrationRow, outside_cents: int, claim: SentClaim | None, claim_cents: int, reason: str, day_id: str | None = None) -> None:
    target: RefundTarget = {"registrationId": reg["id"], "dayId": day_id}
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


def ask_back(event: EventRow, cents: int, method: str | None = None) -> str:
    return ask_back_text(event["creatorName"], cents, method)


def card_back_words(event: EventRow, reg: RefundBasis, terms: CancelTermsFull, back_cents: int, kept_fee_cents: int, *, late: bool) -> str:
    fee = f" {format_money(kept_fee_cents)} of the card fee isn’t given back." if kept_fee_cents else ""
    how = "Late" if late else "Free"
    return f"{how} cancellation: {format_money(back_cents)} back.{fee}{ask_back(event, terms['outsideBackCents'], reg.get('payMethod'))}"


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
