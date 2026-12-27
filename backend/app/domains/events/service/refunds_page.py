from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db
from app.domains.events.repo import refunds_page as repo
from app.domains.events.service.events import require_event_row
from app.domains.events.service.perms import require_perms
from app.shared.action_request import action_request
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.time import format_date_time

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.events.types import EventRefunds, EventRow, RefundDayEntry, RefundMarkSent, RefundRow


def _reason_for(reason: str | None) -> str:
    if not reason:
        return ""
    return f" for {reason[:1].lower()}{reason[1:]}"


async def _day_entries(t: Db, event: EventRow) -> tuple[list[RefundDayEntry], int | None]:
    options = await t.query(repo.OPTION_DAY_PRICES, [event["id"]])
    shares: set[int] = set()
    for o in options:
        days = o["days"] or 0
        if o["price"] and days:
            shares.add(o["price"] // days if o["price"] % days == 0 else -1)
    per_camper = next(iter(shares)) if len(shares) == 1 and next(iter(shares)) >= 0 else None
    if event["status"] == "cancelled":
        reason = event["cancelReason"]
        headline = f"{event['title']} was cancelled{_reason_for(reason)}."
        return [{"dayId": None, "dayLabel": None, "reason": reason, "perCamperCents": None, "headline": headline}], None
    days = await t.query(repo.CANCELLED_DAYS, [event["id"]])
    out: list[RefundDayEntry] = []
    for d in days:
        label = format_date_time(d["startsAt"], event["timezone"], {"hour": None, "minute": None})
        headline = f"{label} was cancelled{_reason_for(d['cancelReason'])}."
        if per_camper is not None:
            headline += f" Each camper gets one day back: {format_money(per_camper)}."
        out.append({"dayId": d["id"], "dayLabel": label, "reason": d["cancelReason"], "perCamperCents": per_camper, "headline": headline})
    return out, per_camper


def _row(r: dict, event: EventRow) -> RefundRow:
    card, fee, due, sent = r["cardBackCents"], r["cardFeeBackCents"], r["dueCents"], r["sentCents"]
    payer = r["parentName"] if r["parentName"] is not None else r["playerName"]
    if due > 0:
        method = r["dueMethod"] or "cash"
        way = method if method in ("venmo", "zelle", "cash") else "cash"
        by = f" by {way.title()}" if way != "cash" else " in cash"
        line = f"Send {format_money(due)}{by}."
        if sent > 0:
            line += f" Already sent {format_money(sent)}."
        if card > 0:
            line += f" {format_money(card + fee)} went back to their card ({format_money(card)} + {format_money(fee)} card fee)."
        refund_id = r["dueId"] if r["dueCount"] == 1 else None
        entry: dict = {"registrationId": r["id"], "refundId": refund_id}
        mark: RefundMarkSent = {
            "title": f"Mark {format_money(due)} as sent?",
            "body": f"Only do this after you send it{by}. {first_name(payer)} is told.",
            "button": "Mark sent",
            "command": "events.refundSent",
            "input": entry,
            "request": action_request("events.refundSent", entry),
        }
        return {
            "registrationId": r["id"],
            "refundId": refund_id,
            "playerName": r["playerName"],
            "parentName": payer,
            "photoUrl": r["photoUrl"],
            "amountCents": due + card + fee,
            "feeCents": fee,
            "way": way,  # type: ignore[typeddict-item]
            "state": "to_send",
            "sentAt": None,
            "line": line,
            "owesCents": r["owesCents"],
            "markSent": mark,
        }
    if sent > 0:
        method = r["sentMethod"] or "cash"
        way = method if method in ("venmo", "zelle", "cash") else "cash"
        by = f" by {way.title()}" if way != "cash" else " in cash"
        line = f"You sent {format_money(sent)}{by}."
        if card > 0:
            line += f" {format_money(card + fee)} went back to their card ({format_money(card)} + {format_money(fee)} card fee)."
        return _done_row(r, payer, way, sent + card + fee, fee, "sent", r["sentAt"], line)
    if card > 0:
        back = format_money(card + fee)
        return _done_row(
            r, payer, "card", card + fee, fee, "refunded", None, f"{back} went back to their card ({format_money(card)} + {format_money(fee)} card fee)."
        )
    line = "Nothing to refund."
    if r["owesCents"] > 0:
        line += f" Now owes {format_money(r['owesCents'])}."
    return _done_row(r, payer, "none", 0, 0, "nothing", None, line)


def _done_row(r: dict, payer: str, way: str, amount: int, fee: int, state: str, sent_at, line: str) -> RefundRow:
    return {
        "registrationId": r["id"],
        "refundId": None,
        "playerName": r["playerName"],
        "parentName": payer,
        "photoUrl": r["photoUrl"],
        "amountCents": amount,
        "feeCents": fee,
        "way": way,  # type: ignore[typeddict-item]
        "state": state,  # type: ignore[typeddict-item]
        "sentAt": sent_at,
        "line": line,
        "owesCents": r["owesCents"],
        "markSent": None,
    }


async def event_refunds(db: Db, actor: Actor, event_id: str) -> EventRefunds:
    await require_perms(db, actor, event_id, "canManageMoney")
    event = await require_event_row(db, event_id)
    days, per_camper = await _day_entries(db, event)
    day_rows = await db.query(repo.REFUND_ROWS, [event_id])
    rows = [_row(r, event) for r in day_rows]
    auto_back = sum(r["cardBackCents"] + r["cardFeeBackCents"] for r in day_rows)
    to_send = sum(r["dueCents"] for r in day_rows)
    if days:
        short = ", ".join(d["dayLabel"].split(", ")[-1].strip() if d["dayLabel"] else event["title"] for d in days)
        refunds_line = f"{short} cancelled" + (f" · {format_money(per_camper)} a day per camper" if per_camper is not None else "")
    else:
        refunds_line = None
    return {
        "eventId": event_id,
        "title": event["title"],
        "wholeCancelled": event["status"] == "cancelled",
        "headline": days[0]["headline"] if days else None,
        "refundsLine": refunds_line,
        "days": days,
        "rows": rows,
        "sums": {"autoBackCents": auto_back, "toSendCents": to_send},
    }
