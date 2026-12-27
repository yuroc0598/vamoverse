from __future__ import annotations

from typing import TYPE_CHECKING, TypedDict

from app.core import clock
from app.core.text import fill
from app.domains.bookings.repo.status import OPEN_STATUSES
from app.domains.bookings.service import confirm_texts as confirm_svc
from app.domains.bookings.service.records import as_dt
from app.shared import format
from app.shared import time as time_fmt
from app.shared.fees import processing_fee_cents
from app.shared.names import first_name
from app.shared.wording import ADMIT_COPY, BOOKING_COPY, CANCEL_COPY

if TYPE_CHECKING:
    from app.domains.bookings.service.roster import RosterFinance
    from app.domains.bookings.types import MoneyRow, RosterRow
    from app.domains.schedule.types import SessionView


class AdmitTexts(TypedDict):
    admitLabel: str | None
    admitTitle: str | None
    admitConfirm: str | None


def admit_texts(row: RosterRow | None, session: SessionView | None, offered: str | None = None) -> AdmitTexts:
    if not row or not session:
        return {"admitLabel": None, "admitTitle": None, "admitConfirm": None}
    name = first_name(row["playerName"])
    return {
        "admitLabel": fill(ADMIT_COPY["button"], name=name),
        "admitTitle": fill(ADMIT_COPY["askTitle"], name=name),
        "admitConfirm": format.admit_ask_text(
            format.AdmitAsk(
                group=session["title"],
                capacity=session["capacity"],
                taken=session["seatsTaken"],
                name=name,
                count=session["seatsTaken"] + 1,
                price_cents=session["priceCents"],
                offered=offered,
            )
        ),
    }


def remove_confirm(r: RosterRow, fin: RosterFinance, freed_line: str | None, waiter_first: str | None) -> str | None:
    if r["status"] not in OPEN_STATUSES:
        return None
    if r["paymentStatus"] == "paid":
        first = first_name(r["contactName"] or r["playerName"]) if r["junior"] else first_name(r["playerName"])
        base = r["priceCents"]
        fee = r["feeShareCents"] if r["feeShareCents"] is not None else processing_fee_cents(base)
        body = fill(
            CANCEL_COPY["removeCardTold"],
            name=first,
            refund=format.format_money(base + fee),
            base=format.format_money(base),
            fee=format.format_money(fee),
        )
        if freed_line and waiter_first:
            body += f" {fill(CANCEL_COPY['removeOffered'], waiter=waiter_first)}"
        return body
    remove_row: MoneyRow = {
        "playerName": r["playerName"],
        "payerName": r["contactName"],
        "payMethod": r["payMethod"],
        "paymentStatus": r["paymentStatus"],
        "priceCents": fin["owedAmount"],
        "status": r["status"],
        "sentCents": fin["sentCents"],
        "sentMethod": fin["sentMethod"],
        "sentAt": fin["sentAt"],
        "notReceivedAt": fin["notReceivedAt"],
        "cardLeftCents": fin["cardLeftCents"],
    }
    remove_extra = f" {freed_line}" if freed_line and r["status"] in ("confirmed", "held", "offered") else ""
    return f"{confirm_svc.remove_confirm_text(remove_row)}{remove_extra}"


def remove_title(r: RosterRow, session: SessionView | None) -> str | None:
    if r["status"] not in OPEN_STATUSES or session is None:
        return None
    day = time_fmt.format_date_time(session["startsAt"], session["timezone"], {"hour": None, "minute": None})
    return fill(CANCEL_COPY["removeTitle"], name=first_name(r["playerName"]), session=session["title"], date=day)


def invite_remindable(r: RosterRow, session: SessionView | None, scheduled: bool, started: bool) -> bool:
    if r["status"] != "invited" or session is None or not scheduled or started:
        return False
    if r["offerExpiresAt"] is not None and clock.ms(as_dt(r["offerExpiresAt"])) <= clock.ms(clock.business_now()):
        return False
    return not (r["lastManualAt"] is not None and clock.ms(as_dt(r["lastManualAt"])) > clock.ms(clock.business_now()) - 24 * 3_600_000)


def remind_invite_confirm(r: RosterRow, session: SessionView | None, time_zone: str, started: bool) -> str | None:
    if session is None or not invite_remindable(r, session, session["status"] == "scheduled", started):
        return None
    return fill(
        BOOKING_COPY["remindInviteConfirm"],
        name=first_name(r["contactName"]),
        item=session["title"],
        day=time_fmt.format_date_time(as_dt(session["startsAt"]), time_zone, {"hour": None, "minute": None}),
    )
