from datetime import datetime
from typing import Literal, TypedDict

from app.core import clock
from app.core.db import Db
from app.core.text import fill
from app.domains.accounts.service.players import player_ratings
from app.domains.bookings.repo import queries as repo
from app.domains.bookings.repo.status import OPEN_STATUSES
from app.domains.bookings.service import confirm_texts as confirm_svc
from app.domains.bookings.service import owed as owed_svc
from app.domains.bookings.service.allocation import admit_max
from app.domains.bookings.service.records import clash_text
from app.domains.bookings.types import BookingStatus, MoneyRow, PaymentStatus, RosterActions, RosterEntry, RosterRow
from app.domains.coaches.service import profile as profile_svc
from app.domains.payments.service import direct as pay_direct
from app.domains.payments.service import paid_fix as paid_fix_svc
from app.domains.payments.service import refunds_due as refunds_svc
from app.domains.payments.types import ClaimColumns, OutsideMethod, PaidFix, RefundSums, SentClaim
from app.domains.schedule.service import sessions as sched_sessions
from app.domains.schedule.types import SessionView
from app.shared import format
from app.shared.names import first_name
from app.shared.wording import ADMIT_COPY, MARK_PAID_COPY, ROSTER_PAYMENT_LABELS

CLOSED_ROSTER = ["cancelled", "late_cancelled"]
PAYMENT_SHOWN = ["confirmed", "attended", "no_show", "late_cancelled", "cancelled"]


class RosterFinance(TypedDict):
    owed: bool
    playerOwes: bool
    owedAmount: int
    cardTiming: Literal["at_booking", "after_session", "day_before"] | None
    sentMethod: Literal["venmo", "zelle"] | None
    sentAt: datetime | None
    sentCents: int | None
    sentBackCents: int
    notReceivedAt: datetime | None
    refundOpenCents: int
    refundOpenMethod: Literal["venmo", "zelle", "cash"] | None
    refundSentCents: int
    refundSentMethod: Literal["venmo", "zelle", "cash"] | None
    refundSentAt: datetime | None
    cardBackCents: int
    cardFeeBackCents: int
    cardLeftCents: int
    movedAt: datetime | None
    moveAnsweredAt: datetime | None
    moveDeclinedAt: datetime | None


class RosterDecisions(TypedDict):
    remindable: bool
    early: bool
    admittable: bool
    ways: list[OutsideMethod]


class RosterTexts(TypedDict):
    paymentText: str | None
    markPaidConfirm: str | None
    markPaidLabel: str
    whoText: str
    remindedText: str | None
    noShowConfirm: str | None
    removeConfirm: str | None


class RosterLookups(TypedDict):
    fixes: dict[str, PaidFix]
    clash: dict[str, str | None]
    payWays: list[OutsideMethod]
    freedLine: str | None
    roomToAdmit: bool


class AdmitTexts(TypedDict):
    admitLabel: str | None
    admitConfirm: str | None


def _roster_actions(r: RosterRow, owed: bool, started: bool, remindable: bool, scheduled: bool = True) -> RosterActions:
    settled_online = r["payMethod"] == "card" or r["paymentStatus"] == "credit"
    return {
        "markPaid": owed,
        "admit": scheduled and not started and r["status"] == "waitlisted",
        "waive": owed and r["status"] != "confirmed",
        "remind": owed and remindable,
        "remove": not started and r["status"] in ("confirmed", "held", "invited", "offered", "waitlisted"),
        "approve": r["status"] == "requested",
        "decline": r["status"] == "requested",
        "attendance": started and (r["status"] == "confirmed" or (r["status"] in ("attended", "no_show") and not settled_online)),
        "refundSent": False,
    }


def _roster_payment_text(
    status: BookingStatus, payment_status: PaymentStatus, pay_method: Literal["card", "venmo", "zelle", "cash"] | None, owed_cents: int, claimed: bool
) -> str | None:
    if status not in PAYMENT_SHOWN or not ROSTER_PAYMENT_LABELS.get(payment_status) or (claimed and not owed_cents):
        return None
    return format.not_paid_amount(owed_cents) if owed_cents > 0 else format.payment_label(payment_status, pay_method)


def admit_texts(row: RosterRow | None, session: SessionView | None) -> AdmitTexts:
    if not row or not session:
        return {"admitLabel": None, "admitConfirm": None}
    name = first_name(row["playerName"])
    return {
        "admitLabel": fill(ADMIT_COPY["button"], name=name),
        "admitConfirm": format.admit_confirm_text(
            format.AdmitConfirm(
                group=session["title"],
                capacity=session["capacity"],
                taken=session["seatsTaken"],
                name=name,
                count=max(session["capacity"], session["seatsTaken"] + 1),
                kids=False,
                daily=False,
                payer=row["contactName"],
                amount_cents=session["priceCents"],
                method=row["payMethod"],
                methods=session["methods"],
            )
        ),
    }


def _with_clash(t: AdmitTexts, clash: str | None) -> AdmitTexts:
    if clash and t.get("admitConfirm"):
        return {**t, "admitConfirm": clash}
    return t


def _admittable(status: BookingStatus, scheduled: bool, started: bool, room_to_admit: bool) -> bool:
    return status == "waitlisted" and scheduled and not started and room_to_admit


def _row_ways(r: RosterRow, pay_ways: list[OutsideMethod], started: bool) -> list[OutsideMethod]:
    if pay_ways or not (r["paymentStatus"] == "failed" or r["paymentStatus"] == "charging" or (r["payMethod"] == "card" and started)):
        return pay_ways
    return paid_fix_svc.outside_methods(["venmo", "zelle", "cash"])


async def _roster_lookups(db: Db, session: SessionView | None, rows: list[RosterRow], scheduled: bool, started: bool, room_to_admit: bool) -> RosterLookups:
    fixes = await paid_fix_svc.paid_fixes(db, booking_ids=[r["bookingId"] for r in rows])
    clash: dict[str, str | None] = {}
    if session is not None and session["capacity"] == 1:
        for r in rows:
            if _admittable(r["status"], scheduled, started, room_to_admit):
                clash[r["bookingId"]] = await clash_text(db, session, first_name(r["playerName"]))
    pay_ways = paid_fix_svc.outside_methods(session["methods"] if session is not None else [])
    waiter = next((r for r in rows if r["status"] == "waitlisted"), None)
    seat_holders = sum(1 for r in rows if r["status"] in ("confirmed", "held", "offered"))
    freed_line = None
    if waiter is not None and session is not None and seat_holders - 1 < session["capacity"]:
        if session["priceCents"] <= 0:
            template = ADMIT_COPY["freedLessonFree"]
        elif waiter["payMethod"] == "card":
            template = ADMIT_COPY["freedLessonOffered"]
        elif waiter["contactName"] == waiter["playerName"]:
            template = ADMIT_COPY["freedLessonPaySelf"]
        else:
            template = ADMIT_COPY["freedLessonPay"]
        freed_line = fill(template, name=waiter["playerName"], payer=waiter["contactName"], amount=format.format_money(waiter["priceCents"]))
    return {"fixes": fixes, "clash": clash, "payWays": pay_ways, "freedLine": freed_line, "roomToAdmit": room_to_admit}


def _entry_payment_text(r: RosterRow, fin: RosterFinance, sent_claim: SentClaim | None) -> str | None:
    if r["status"] in CLOSED_ROSTER:
        return format.money_fate_text(
            card_back_cents=fin["cardBackCents"],
            card_fee_back_cents=fin["cardFeeBackCents"],
            sent_back_cents=fin["refundSentCents"],
            open_back_cents=fin["refundOpenCents"],
            open_back_method=fin["refundOpenMethod"],
        ) or _roster_payment_text(r["status"], r["paymentStatus"], r["payMethod"], 0, False)
    return (
        " · ".join(
            [
                p
                for p in [
                    _roster_payment_text(
                        r["status"],
                        r["paymentStatus"],
                        r["payMethod"],
                        pay_direct.unclaimed(fin["owedAmount"], sent_claim) if fin["owed"] else 0,
                        sent_claim is not None,
                    ),
                    MARK_PAID_COPY["cardFailed"] if fin["owed"] and r["paymentStatus"] == "failed" and not sent_claim else None,
                    MARK_PAID_COPY["notArrived"] if fin["owed"] and not sent_claim and fin["notReceivedAt"] else None,
                ]
                if p
            ]
        )
        or None
    )


def _entry_remove_confirm(r: RosterRow, fin: RosterFinance, freed_line: str | None) -> str | None:
    if r["status"] not in OPEN_STATUSES:
        return None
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


def _entry_decisions(r: RosterRow, fin: RosterFinance, session: SessionView | None, lookups: RosterLookups, scheduled: bool, started: bool) -> RosterDecisions:
    return {
        "remindable": fin["owed"]
        and session is not None
        and owed_svc.pay_window_open(
            {
                **r,
                "cardTiming": fin["cardTiming"],
                "startsAt": session["startsAt"],
                "endsAt": session["endsAt"],
                "cancelWindowHours": session["cancelWindowHours"],
            },
            clock.ms(clock.business_now()),
        )
        and owed_svc.can_remind({**r, "playerOwes": fin["playerOwes"]}),
        "early": not fin["owed"] and scheduled and r["status"] == "confirmed" and r["paymentStatus"] in ("due", "failed"),
        "admittable": _admittable(r["status"], scheduled, started, lookups["roomToAdmit"]),
        "ways": _row_ways(r, lookups["payWays"], started),
    }


def _entry_texts(
    r: RosterRow,
    fin: RosterFinance,
    decisions: RosterDecisions,
    sent_claim: SentClaim | None,
    session: SessionView | None,
    time_zone: str,
    started: bool,
    freed_line: str | None,
) -> RosterTexts:
    no_show_row: MoneyRow = {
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
        "cardTiming": fin["cardTiming"],
    }
    return {
        "paymentText": _entry_payment_text(r, fin, sent_claim),
        "markPaidConfirm": format.mark_paid_confirm(
            r["playerName"],
            pay_direct.unclaimed(fin["owedAmount"], sent_claim) or fin["owedAmount"],
            format.lesson_what(session["title"], session["startsAt"], session["timezone"]) if session is not None else None,
        )
        if fin["owed"] or decisions["early"]
        else None,
        "markPaidLabel": MARK_PAID_COPY["gotIt"] if sent_claim else MARK_PAID_COPY["button"],
        "whoText": owed_svc.who_text(r["playerName"], r["contactName"] if r["junior"] else None),
        "remindedText": owed_svc.reminded_text(r["lastRemindedAt"], time_zone) if fin["owed"] else None,
        "noShowConfirm": confirm_svc.no_show_confirm_text(no_show_row, session)
        if started and session is not None and r["status"] in ("confirmed", "attended")
        else None,
        "removeConfirm": _entry_remove_confirm(r, fin, freed_line),
    }


def _entry_finance(r: RosterRow) -> RosterFinance:
    return {
        "owed": r["owed"],
        "playerOwes": r["playerOwes"],
        "owedAmount": r["owedAmount"],
        "cardTiming": r["cardTiming"],
        "sentMethod": r["sentMethod"],
        "sentAt": r["sentAt"],
        "sentCents": r["sentCents"],
        "sentBackCents": r["sentBackCents"],
        "notReceivedAt": r["notReceivedAt"],
        "refundOpenCents": r["refundOpenCents"],
        "refundOpenMethod": r["refundOpenMethod"],
        "refundSentCents": r["refundSentCents"],
        "refundSentMethod": r["refundSentMethod"],
        "refundSentAt": r["refundSentAt"],
        "cardBackCents": r["cardBackCents"],
        "cardFeeBackCents": r["cardFeeBackCents"],
        "cardLeftCents": r["cardLeftCents"],
        "movedAt": r["movedAt"],
        "moveAnsweredAt": r["moveAnsweredAt"],
        "moveDeclinedAt": r["moveDeclinedAt"],
    }


def _roster_entry(r: RosterRow, session: SessionView | None, lookups: RosterLookups, time_zone: str, scheduled: bool, started: bool) -> RosterEntry:
    fin = _entry_finance(r)
    decisions = _entry_decisions(r, fin, session, lookups, scheduled, started)
    claim: ClaimColumns = {
        "sentMethod": fin["sentMethod"],
        "sentAt": fin["sentAt"],
        "sentCents": fin["sentCents"],
        "sentBackCents": fin["sentBackCents"],
        "notReceivedAt": fin["notReceivedAt"],
    }
    sent_claim = pay_direct.sent_claim_of(claim) if fin["owed"] and fin["playerOwes"] else None
    texts = _entry_texts(r, fin, decisions, sent_claim, session, time_zone, started, lookups["freedLine"])
    sums: RefundSums = {
        "refundOpenCents": fin["refundOpenCents"],
        "refundOpenMethod": fin["refundOpenMethod"],
        "refundSentCents": fin["refundSentCents"],
        "refundSentMethod": fin["refundSentMethod"],
        "refundSentAt": fin["refundSentAt"],
    }
    views = refunds_svc.refund_views(
        sums,
        player_name=r["contactName"],
        payee_name=session["providerName"] if session is not None else "",
        time_zone=session["timezone"] if session is not None else "UTC",
    )
    return {
        "bookingId": r["bookingId"],
        "playerId": r["playerId"],
        "playerName": r["playerName"],
        "junior": r["junior"],
        "contactName": r["contactName"],
        "guardianName": r["guardianName"],
        "photoUrl": r["photoUrl"],
        "status": r["status"],
        "payMethod": r["payMethod"],
        "paymentStatus": r["paymentStatus"],
        "priceCents": r["priceCents"],
        "waitlistedAt": r["waitlistedAt"],
        "tier": r["tier"],
        "lastRemindedAt": r["lastRemindedAt"],
        "ratings": player_ratings(r),
        "change": "declined"
        if fin["moveDeclinedAt"]
        else ("accepted" if fin["movedAt"] and fin["moveAnsweredAt"] else ("pending" if fin["movedAt"] else None)),
        **texts,
        "paidFix": lookups["fixes"].get(r["bookingId"]),
        "markPaidMethods": decisions["ways"],
        "markPaidMethod": next((m for m in decisions["ways"] if m == (fin["sentMethod"] if fin["sentMethod"] is not None else r["payMethod"])), None),
        "owedCents": pay_direct.unclaimed(fin["owedAmount"], sent_claim) if fin["owed"] else 0,
        "canRemind": decisions["remindable"],
        "sentClaim": sent_claim,
        "refundDirect": views["refundDirect"],
        "refundSent": views["refundSent"],
        **_with_clash(
            admit_texts(r if decisions["admittable"] else None, session),
            lookups["clash"].get(r["bookingId"]) if decisions["admittable"] else None,
        ),
        "actions": {
            **_roster_actions(r, fin["owed"], started, decisions["remindable"], scheduled),
            "markPaid": fin["owed"] or decisions["early"],
            "admit": decisions["admittable"],
            "refundSent": fin["refundOpenCents"] > 0,
        },
    }


async def list_roster(db: Db, provider_id: str, session_id: str) -> list[RosterEntry]:
    rows: list[RosterRow] = await db.query(repo.ROSTER, [session_id, provider_id])
    session = await sched_sessions.get_session(db, session_id)
    started = session is not None and clock.ms(session["startsAt"]) <= clock.ms(clock.business_now())
    time_zone = await profile_svc.provider_time_zone(db, provider_id)
    scheduled = session is not None and session["status"] == "scheduled"
    room_to_admit = session is not None and max(session["capacity"], session["seatsTaken"] + 1) <= admit_max(session["kind"])
    lookups = await _roster_lookups(db, session, rows, scheduled, started, room_to_admit)
    return [_roster_entry(r, session, lookups, time_zone, scheduled, started) for r in rows]
