from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db
from app.domains.bookings.repo import session_cancel as repo
from app.shared.action_request import action_request
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.time import format_date_time

if TYPE_CHECKING:
    from app.domains.bookings.types_cancel import SessionCancelSummary
    from app.domains.schedule.types import SessionView


def _send_row(r: dict, payer: str, amount: int) -> dict:
    method = r["dueMethod"] or "cash"
    by = f" by {method.title()}" if method != "cash" else " in cash"
    refund_id = r["dueId"] if r["dueCount"] == 1 else None
    entry: dict = {"bookingId": r["id"], "refundId": refund_id}
    return {
        "bookingId": r["id"],
        "refundId": refund_id,
        "playerName": r["playerName"],
        "parentName": payer,
        "amountCents": amount,
        "way": method,
        "line": f"Send {format_money(amount)} to {first_name(payer)}{by}.",
        "markSent": {
            "title": f"Mark {format_money(amount)} as sent?",
            "body": f"Only do this after you send it{by}. {first_name(payer)} is told.",
            "button": "Mark sent",
            "command": "bookings.refundSent",
            "input": entry,
            "request": action_request("bookings.refundSent", entry),
        },
    }


def _check_line(r: dict, amount: int, method: str | None) -> dict:
    return {
        "bookingId": r["id"],
        "playerName": r["playerName"],
        "line": f"{first_name(r['playerName'])} says they paid {format_money(amount)} by {(method or 'venmo').title()}.",
    }


async def cancel_summary(db: Db, session: SessionView) -> SessionCancelSummary | None:
    if session["status"] != "cancelled":
        return None
    rows = await db.query(repo.SUMMARY_BOOKINGS, [session["id"]])
    [stamp] = await db.query(repo.SESSION_CANCELLED_AT, [session["id"]])
    day = format_date_time(session["startsAt"], session["timezone"], {"hour": None, "minute": None})
    reason = session.get("cancelReason")
    headline = f"{day}’s {session['title']} was cancelled{f' for {reason[:1].lower()}{reason[1:]}' if reason else ''}."
    to_send = []
    to_check = []
    unpaid = []
    for r in rows:
        payer = r["parentName"] if r["parentName"] is not None else r["playerName"]
        cash_due = r["dueCents"] - r["dueClaimCents"]
        if cash_due > 0:
            to_send.append(_send_row(r, payer, cash_due))
        if r["dueClaimCents"] > 0:
            to_check.append(_check_line(r, r["dueClaimCents"], r["dueMethod"]))
        elif r["reportedCents"] is not None:
            to_check.append(_check_line(r, r["reportedCents"], r["reportedMethod"]))
        elif r["sentCents"] is not None and r["paymentStatus"] not in ("paid", "paid_external", "credit", "refunded", "waived"):
            to_check.append(_check_line(r, r["sentCents"], r["sentMethod"]))
        elif r["dueCents"] == 0 and r["cardBackCents"] == 0 and r["paymentStatus"] in ("none", "due", "failed"):
            unpaid.append({"bookingId": r["id"], "playerName": r["playerName"]})
    card_back = sum(r["cardBackCents"] for r in rows)
    card_fee = sum(r["cardFeeBackCents"] for r in rows)
    return {
        "reason": reason,
        "reasonKey": session.get("cancelReasonKey"),
        "note": session.get("cancelNote"),
        "cancelledBy": session["providerName"],
        "cancelledAt": stamp["at"],
        "headline": headline,
        "cardBackCents": card_back,
        "cardFeeBackCents": card_fee,
        "toSend": to_send,
        "toCheck": to_check,
        "unpaid": unpaid,
        "sums": {"autoBackCents": card_back + card_fee, "toSendCents": sum(t["amountCents"] for t in to_send)},
    }
