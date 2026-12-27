from __future__ import annotations

from collections.abc import Mapping
from typing import TYPE_CHECKING, Any, Literal, TypedDict

from app.core import text
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.core.ids import new_id
from app.core.text import fill
from app.domains.payments.repo.refunds_due import (
    ACKNOWLEDGE_SQL,
    TO_REFUND_SQL,
    add_refund_due_sql,
    clear_refund_notifications_sql,
    mark_refund_sent_sql,
    refunds_for_order_sql,
    refunds_for_sql,
)
from app.domains.payments.service.claim_checks import open_claim_check
from app.domains.payments.types import RefundAcknowledged
from app.shared.format import format_money
from app.shared.time import format_date_time
from app.shared.wording import PAY_METHOD_LABELS, REFUND_REASON_COPY

if TYPE_CHECKING:
    from app.core.clock import Instant
    from app.domains.payments.types import RefundCtx, RefundTarget, RefundViews, Target, ToRefund
    from app.shared.types import DirectMethod

SENT_BY = {"venmo": "by Venmo", "zelle": "by Zelle", "cash": "in cash"}


def paid_you_text(player_name: str, method: str | None, cents: int | None = None) -> str:
    amount = f" {format_money(cents)}" if cents else ""
    how = f" {SENT_BY[method]}" if method in ("venmo", "zelle", "cash") else ""
    return f"{player_name} paid you{amount}{how}"


def _refund_confirm_text(player_name: str, cents: int, method: DirectMethod) -> str:
    return f"Did you send {player_name} {format_money(cents)} {SENT_BY[method]}?"


def _refund_record_text(cents: int, method: DirectMethod, at: Instant, time_zone: str, sender: str | None = None) -> str:
    who = f"{sender} sent your" if sender else "You sent"
    return f"{who} {format_money(cents)} back {SENT_BY[method]} · {format_date_time(at, time_zone, {'weekday': None, 'hour': None, 'minute': None})}"


def refund_views(s: Mapping[str, Any], *, player_name: str, payee_name: str, time_zone: str, for_player: bool | None = None) -> RefundViews:
    return {
        "refundDirect": {
            "amountCents": s["refundOpenCents"],
            "method": s["refundOpenMethod"] if s["refundOpenMethod"] is not None else "cash",
            "payeeName": payee_name,
            "confirm": _refund_confirm_text(player_name, s["refundOpenCents"], s["refundOpenMethod"] if s["refundOpenMethod"] is not None else "cash"),
        }
        if s["refundOpenCents"] > 0
        else None,
        "refundSent": {
            "amountCents": s["refundSentCents"],
            "method": s["refundSentMethod"] if s["refundSentMethod"] is not None else "cash",
            "payeeName": payee_name,
            "at": s["refundSentAt"],
            "text": _refund_record_text(
                s["refundSentCents"],
                s["refundSentMethod"] if s["refundSentMethod"] is not None else "cash",
                s["refundSentAt"],
                time_zone,
                payee_name if for_player else None,
            ),
        }
        if s["refundSentCents"] > 0 and s["refundSentAt"]
        else None,
    }


class _Where(TypedDict):
    col: Literal["booking_id", "registration_id"]
    id: str


def _where(target: RefundTarget) -> _Where:
    if "bookingId" in target:
        return {"col": "booking_id", "id": target["bookingId"]}
    return {"col": "registration_id", "id": target["registrationId"]}


async def add_refund_due(
    t: Db,
    *,
    provider_id: str,
    target: RefundTarget,
    cents: int,
    method: DirectMethod,
    reason: str,
    from_claim: bool | None = None,
    claim: Mapping[str, Any] | None = None,
) -> None:
    if claim:
        claim_target: Target = {"bookingId": target["bookingId"]} if "bookingId" in target else {"registrationId": target["registrationId"]}
        await open_claim_check(
            t,
            {
                "providerId": provider_id,
                "target": claim_target,
                "claimCents": claim["amountCents"],
                "method": method,
                "claimedAt": claim["at"],
                "backCents": cents if from_claim else 0,
                "beforeCents": claim["backCents"] if "registrationId" in target else 0,
                "overCents": claim.get("overCents", 0),
                "reason": reason,
            },
        )
        if from_claim:
            return
    if cents <= 0:
        return
    loc = _where(target)
    await t.query(
        add_refund_due_sql(loc["col"]),
        [new_id("rfd"), provider_id, loc["id"], cents, method, text.cut(reason, 0, 200), bool(from_claim), target.get("dayId")],
    )


async def refunds_for(db: Db, target: RefundTarget, ctx: RefundCtx) -> RefundViews:
    loc = _where(target)
    sums = await maybe_one(db, refunds_for_sql(loc["col"]), [loc["id"]])
    assert sums is not None
    return refund_views(sums, player_name=ctx["playerName"], payee_name=ctx["payeeName"], time_zone=ctx["timeZone"], for_player=True)


async def refunds_for_order(db: Db, order_id: str, ctx: RefundCtx) -> RefundViews:
    sums = await maybe_one(db, refunds_for_order_sql(), [order_id])
    assert sums is not None
    return refund_views(sums, player_name=ctx["playerName"], payee_name=ctx["payeeName"], time_zone=ctx["timeZone"], for_player=True)


async def mark_refund_sent(t: Db, target: RefundTarget, by_user_id: str, refund_id: str | None = None) -> dict[str, Any] | None:
    loc = _where(target)
    rows = await t.query(mark_refund_sent_sql(loc["col"]), [loc["id"], by_user_id, refund_id])
    if not rows:
        return None
    await t.query(clear_refund_notifications_sql(loc["col"]), [loc["id"]])
    return {"amountCents": sum(r["amountCents"] for r in rows), "method": rows[0]["method"], "ids": sorted(r["id"] for r in rows)}


async def acknowledge_refund(db: Db, payer_id: str, refund_id: str) -> RefundAcknowledged:
    rows = await db.query(ACKNOWLEDGE_SQL, [refund_id, payer_id])
    if not rows:
        raise fail.not_found("Refund")
    return RefundAcknowledged(acknowledged=True)


def refund_sent_text(payee_name: str, amount_cents: int, method: DirectMethod) -> str:
    words = text.split_words(payee_name)
    who = words[0] if words else payee_name
    how = " in cash" if method == "cash" else f" by {PAY_METHOD_LABELS[method]}"
    return f"{who} sent your {format_money(amount_cents)} back{how}."


async def list_to_refund(db: Db, provider_id: str) -> list[ToRefund]:
    rows = await db.query(TO_REFUND_SQL, [provider_id])
    out: list[ToRefund] = []
    for r in rows:
        payer = r["payerName"] if r["payerName"] is not None else r["playerName"]
        labels: list[str] = []
        for x in r["reasons"]:
            label = REFUND_REASON_COPY.get(x, x)
            labels.append(label if label is not None else x)
        reasons = list(dict.fromkeys(labels))
        reasons.append(fill(REFUND_REASON_COPY["toSend"], amount=format_money(r["amountCents"]), how=SENT_BY[r["method"]]))
        out.append(
            {
                "bookingId": r["bookingId"],
                "registrationId": r["registrationId"],
                "playerName": r["playerName"],
                "payerName": payer,
                "title": r["title"],
                "amountCents": r["amountCents"],
                "method": r["method"],
                "reasons": r["reasons"],
                "reasonText": " · ".join(reasons),
                "since": r["since"],
                "confirm": _refund_confirm_text(payer, r["amountCents"], r["method"]),
            }
        )
    return out
