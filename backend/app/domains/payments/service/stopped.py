from __future__ import annotations

from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core.db import maybe_one
from app.domains.payments.repo import stopped as stopped_repo
from app.domains.payments.service.quote_lines import stopped_lines

if TYPE_CHECKING:
    from app.core.db import Db
    from app.domains.payments.types import PaymentStopped

CLOSED_STATUSES = {"cancelled", "declined"}
SETTLED_PAYMENT_STATUSES = {"paid", "paid_external", "credit", "refunded"}


def _price_totals(stored: dict[str, Any], live: dict[str, Any] | None, purchase: bool) -> tuple[int, int]:
    raw_old = stored.get("detail")
    old_detail = raw_old if isinstance(raw_old, dict) else {}
    raw_new = live.get("detail") if isinstance(live, dict) else None
    new_detail = raw_new if isinstance(raw_new, dict) else {}
    if purchase:
        old = old_detail.get("pkgPrice", stored.get("totalCents", 0))
        return old, new_detail.get("pkgPrice", old)
    old_members = old_detail.get("members", [])
    new_members = new_detail.get("members", [])
    old = sum(m["price"] for m in old_members) if old_members else stored.get("totalCents", 0)
    new = sum(m["price"] for m in new_members) if new_members else old
    return old, new


async def payment_stopped_for(db: Db, kind: str, ref_id: str, status: str, payment_status: str | None = None) -> PaymentStopped | None:
    if kind == "purchase":
        if status != "pending":
            return None
    elif kind != "order" and (status in CLOSED_STATUSES or payment_status in SETTLED_PAYMENT_STATUSES):
        return None
    row = await maybe_one(db, stopped_repo.stopped_payment_sql(kind), [ref_id])
    if row is None:
        return None
    stored = row["quoteSnapshot"] or {}
    outcome = row["quoteOutcome"] or {}
    live = outcome.get("current")
    purchase = row["packagePurchaseId"] is not None
    if purchase:
        zone, provider = "UTC", ""
    elif row["registrationId"] is not None:
        context = await maybe_one(db, stopped_repo.REGISTRATION_STOP_CONTEXT, [row["registrationId"]])
        zone, provider = (context["zone"], context["provider"]) if context else ("UTC", "")
    else:
        context = await maybe_one(db, stopped_repo.BOOKING_STOP_CONTEXT, [row["bookingId"]])
        zone, provider = (context["zone"], context["provider"]) if context else ("UTC", "")
    lead_kind = "purchase" if purchase else "registration" if row["registrationId"] is not None else "booking"
    old_total, new_total = _price_totals(stored, live, purchase)
    reason = outcome.get("reason", "unverifiable")
    old_refund = stored.get("refundCents", 0) or 0
    new_refund = (live or {}).get("refundCents", old_refund)
    return {
        "at": row["updatedAt"],
        "reason": reason,
        "lines": stopped_lines(lead_kind, stored, live, zone, provider, reason, clock.ms(row["updatedAt"]), outcome.get("blockedText")),
        "oldTotalCents": old_total,
        "newTotalCents": new_total,
        "oldRefundCents": old_refund,
        "newRefundCents": new_refund if new_refund is not None else old_refund,
    }
