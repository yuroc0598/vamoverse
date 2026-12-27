from __future__ import annotations

from hashlib import sha256
from typing import TYPE_CHECKING, Any, NotRequired, TypedDict

from app.core import json as codec
from app.core.db import maybe_one
from app.domains.payments.repo import core as pay_repo
from app.domains.payments.service.core import get_payment

if TYPE_CHECKING:
    from app.core.db import Db
    from app.domains.payments.types import Payment


class MoneyQuoteInputs(TypedDict):
    totalCents: int
    refundCents: int
    terms: str
    deadlineMs: int | None
    detail: NotRequired[dict[str, Any]]


class MoneyQuote(MoneyQuoteInputs):
    version: str


class MoneyQuoteCheck(TypedDict):
    ok: bool
    current: MoneyQuote
    reason: str | None


def money_quote_version(total_cents: int, refund_cents: int, terms: str, deadline_ms: int | None) -> str:
    return sha256(codec.text([total_cents, refund_cents, terms, deadline_ms]).encode()).hexdigest()


def build_money_quote(inputs: MoneyQuoteInputs) -> MoneyQuote:
    return {**inputs, "version": money_quote_version(inputs["totalCents"], inputs["refundCents"], inputs["terms"], inputs["deadlineMs"])}


def check_money_quote(sent: MoneyQuote, current_inputs: MoneyQuoteInputs) -> MoneyQuoteCheck:
    current = build_money_quote(current_inputs)
    if (
        sent["version"] == current["version"]
        and sent["totalCents"] == current["totalCents"]
        and sent["refundCents"] == current["refundCents"]
        and sent["terms"] == current["terms"]
        and sent["deadlineMs"] == current["deadlineMs"]
    ):
        return {"ok": True, "current": current, "reason": None}
    if sent["totalCents"] != current["totalCents"]:
        reason = "total_changed"
    elif sent["refundCents"] != current["refundCents"]:
        reason = "refund_changed"
    elif sent["terms"] != current["terms"]:
        reason = "terms_changed"
    elif sent["deadlineMs"] != current["deadlineMs"]:
        reason = "deadline_changed"
    else:
        reason = "version_changed"
    return {"ok": False, "current": current, "reason": reason}


def verify_checkout_quote(stored_version: str | None, stored_snapshot: dict[str, Any] | None, current_inputs: MoneyQuoteInputs) -> MoneyQuoteCheck:
    if not stored_version or not stored_snapshot:
        current = build_money_quote(current_inputs)
        return {"ok": True, "current": current, "reason": None}
    sent: MoneyQuote = {
        "totalCents": stored_snapshot["totalCents"],
        "refundCents": stored_snapshot["refundCents"],
        "terms": stored_snapshot["terms"],
        "deadlineMs": stored_snapshot["deadlineMs"],
        "version": stored_version,
    }
    return check_money_quote(sent, current_inputs)


async def checkout_group(t: Db, lead_id: str) -> tuple[list[Payment], str | None] | None:
    lead = await get_payment(t, lead_id)
    if lead is None:
        return None
    order = await maybe_one(t, pay_repo.QUOTE_LEAD_ORDER, [lead_id])
    order_id = (order or {}).get("order_id")
    if not order_id:
        return [lead], None
    ids = [r["id"] for r in await t.query(pay_repo.QUOTE_ORDER_PAYMENT_IDS, [order_id, lead_id])]
    members = await t.query(pay_repo.OPEN_GROUP, [ids]) if ids else []
    return (members or [lead]), order_id
