from datetime import datetime
from typing import Any, Literal, TypedDict

from app.core import clock
from app.core.db import Db
from app.core.text import fill
from app.domains.accounts.service.players import player_ratings
from app.domains.bookings.repo import queries as repo
from app.domains.bookings.service import cancel_money_text as money_svc
from app.domains.bookings.service import confirm_texts as confirm_svc
from app.domains.bookings.service import owed as owed_svc
from app.domains.bookings.service import request_cards as cards_svc
from app.domains.bookings.service import requests as requests_svc
from app.domains.bookings.service.allocation import admit_max
from app.domains.bookings.service.records import as_dt, clash_text
from app.domains.bookings.service.roster_questions import (
    AdmitTexts,
    admit_texts,
    invite_remindable,
    remind_invite_confirm,
    remove_confirm,
    remove_title,
)
from app.domains.bookings.types import BookingStatus, MoneyRow, PaymentStatus, RosterActions, RosterEntry, RosterRow
from app.domains.coaches.service import profile as profile_svc
from app.domains.payments.service import direct as pay_direct
from app.domains.payments.service import paid_fix as paid_fix_svc
from app.domains.payments.service import refunds_due as refunds_svc
from app.domains.payments.service.claim_checks import open_check_ids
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
    removeTitle: str | None
    remindConfirm: str | None


class RosterLookups(TypedDict):
    fixes: dict[str, PaidFix]
    clash: dict[str, str | None]
    payWays: list[OutsideMethod]
    freedLine: str | None
    roomToAdmit: bool
    offeredId: str | None
    offeredFirst: str | None
    waiterFirst: str | None
    checks: dict[str, str]


def _roster_actions(r: RosterRow, owed: bool, started: bool, remindable: bool, scheduled: bool = True) -> RosterActions:
    settled_online = r["payMethod"] == "card" or r["paymentStatus"] == "credit"
    return {
        "markPaid": owed,
        "admit": scheduled and not started and r["status"] == "waitlisted",
        "waive": owed and r["status"] != "confirmed",
        "remind": remindable,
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


def _with_clash(t: AdmitTexts, clash: str | None) -> AdmitTexts:
    if clash and t.get("admitConfirm"):
        return {**t, "admitConfirm": clash}
    return t


def _row_ways(r: RosterRow, methods: list[OutsideMethod], started: bool) -> list[OutsideMethod]:
    trouble = r["paymentStatus"] in ("failed", "charging") or (r["payMethod"] == "card" and started)
    return paid_fix_svc.mark_paid_ways_for(methods, trouble, paid_fix_svc.reported_way(r))


async def _roster_lookups(db: Db, session: SessionView | None, rows: list[RosterRow], scheduled: bool, started: bool, room_to_admit: bool) -> RosterLookups:
    fixes = await paid_fix_svc.paid_fixes(db, booking_ids=[r["bookingId"] for r in rows])
    clash: dict[str, str | None] = {}
    if session is not None and session["capacity"] == 1:
        for r in rows:
            if requests_svc.admittable(r["status"], scheduled, started, room_to_admit):
                clash[r["bookingId"]] = await clash_text(db, session, first_name(r["playerName"]))
    pay_ways = paid_fix_svc.outside_methods(session["methods"] if session is not None else [])
    waiter = next((r for r in rows if r["status"] == "waitlisted"), None)
    offered = next((r for r in rows if r["status"] == "offered"), None)
    seat_holders = sum(1 for r in rows if r["status"] in ("confirmed", "held", "offered"))
    freed_line = None
    if waiter is not None and session is not None and seat_holders - 1 < session["capacity"]:
        freed_line = fill(ADMIT_COPY["freedLessonOffered"], name=waiter["playerName"])
    return {
        "fixes": fixes,
        "clash": clash,
        "payWays": pay_ways,
        "freedLine": freed_line,
        "roomToAdmit": room_to_admit,
        "offeredId": offered["bookingId"] if offered else None,
        "offeredFirst": first_name(offered["playerName"]) if offered else None,
        "waiterFirst": first_name(waiter["playerName"]) if waiter else None,
        "checks": await open_check_ids(db, [r["bookingId"] for r in rows], []),
    }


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


def _entry_decisions(r: RosterRow, fin: RosterFinance, session: SessionView | None, lookups: RosterLookups, scheduled: bool, started: bool) -> RosterDecisions:
    cash_future = r["payMethod"] == "cash" and session is not None and clock.ms(session["startsAt"]) > clock.ms(clock.business_now())
    return {
        "remindable": (fin["owed"] and session is not None and not cash_future and owed_svc.can_remind({**r, "playerOwes": fin["playerOwes"]}))
        or invite_remindable(r, session, scheduled, started),
        "early": not fin["owed"] and scheduled and r["status"] == "confirmed" and r["paymentStatus"] in ("due", "failed"),
        "admittable": requests_svc.admittable(r["status"], scheduled, started, lookups["roomToAdmit"]),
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
    lookups: RosterLookups,
) -> RosterTexts:
    no_show_row: MoneyRow = {
        "playerName": r["playerName"],
        "payerName": r["contactName"],
        "payMethod": r["payMethod"],
        "paymentStatus": r["paymentStatus"],
        "priceCents": r["priceCents"],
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
            pay_direct.confirm_cents(fin["owedAmount"], sent_claim),
            format.lesson_what(session["title"], session["startsAt"], session["timezone"]) if session is not None else None,
        )
        if fin["owed"] or decisions["early"]
        else None,
        "markPaidLabel": MARK_PAID_COPY["gotIt"] if sent_claim else MARK_PAID_COPY["button"],
        "whoText": owed_svc.who_text(r["playerName"], r["contactName"] if r["junior"] else None),
        "remindedText": owed_svc.reminded_text(r["lastManualAt"], time_zone) if fin["owed"] else None,
        "noShowConfirm": confirm_svc.no_show_confirm_text(no_show_row, session, r["ruleNoShowFeePct"], max(0, r["priceCents"] - fin["owedAmount"]))
        if started and session is not None and r["status"] in ("confirmed", "attended")
        else None,
        "removeConfirm": remove_confirm(r, fin, lookups["freedLine"], lookups["waiterFirst"]),
        "removeTitle": remove_title(r, session),
        "remindConfirm": remind_invite_confirm(r, session, time_zone, started),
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


def _roster_allowed(r: RosterRow, fin: RosterFinance, decisions: RosterDecisions) -> list[Literal["admit", "remove", "remind", "mark_paid"]]:
    allowed: list[Literal["admit", "remove", "remind", "mark_paid"]] = []
    if decisions["admittable"]:
        allowed.append("admit")
    if r["status"] in ("waitlisted", "offered"):
        allowed.append("remove")
    if decisions["remindable"]:
        allowed.append("remind")
    if fin["owed"] or decisions["early"]:
        allowed.append("mark_paid")
    return allowed


def _roster_entry(
    r: RosterRow, session: SessionView | None, lookups: RosterLookups, time_zone: str, scheduled: bool, started: bool, wait: dict[str, Any], version: str
) -> RosterEntry:
    fin = _entry_finance(r)
    decisions = _entry_decisions(r, fin, session, lookups, scheduled, started)
    claim: ClaimColumns = {
        "sentMethod": fin["sentMethod"],
        "sentAt": fin["sentAt"],
        "sentCents": fin["sentCents"],
        "sentBackCents": fin["sentBackCents"],
        "notReceivedAt": fin["notReceivedAt"],
    }
    sent_claim = pay_direct.sent_claim_of(claim, lookups["checks"].get(r["bookingId"])) if fin["owed"] and fin["playerOwes"] else None
    texts = _entry_texts(r, fin, decisions, sent_claim, session, time_zone, started, lookups)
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
        "cancelReasonKey": r["cancelReasonKey"],
        "cancelNote": r["cancelNote"],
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
        **pay_direct.open_money(fin["owed"], fin["owed"] or decisions["early"], fin["owedAmount"], sent_claim),
        "canRemind": decisions["remindable"],
        "sentClaim": sent_claim,
        "refundDirect": views["refundDirect"],
        "refundSent": views["refundSent"],
        **_with_clash(
            admit_texts(
                r if decisions["admittable"] else None,
                session,
                lookups["offeredFirst"] if lookups["offeredId"] != r["bookingId"] else None,
            ),
            lookups["clash"].get(r["bookingId"]) if decisions["admittable"] else None,
        ),
        "actions": {
            **_roster_actions(r, fin["owed"], started, decisions["remindable"], scheduled),
            "markPaid": fin["owed"] or decisions["early"],
            "admit": decisions["admittable"],
            "refundSent": fin["refundOpenCents"] > 0,
        },
        "state": cards_svc.line_state(r["status"]),
        "position": wait.get("position"),
        "heldUntil": wait.get("offerExpiresAt"),
        "paid": cards_svc.paid_state(r["status"], r["paymentStatus"], fin["owed"], sent_claim is not None),
        "admitPreview": wait.get("admitPreview"),
        "version": version,
        "cancelMoneyText": money_svc.cancel_money_text(r),
        "allowed": _roster_allowed(r, fin, decisions),
    }


def _offer_dead(status: str, offer_expires_at: Any, started: bool) -> bool:
    if status != "offered":
        return False
    if started:
        return True
    return offer_expires_at is not None and clock.ms(as_dt(offer_expires_at)) <= clock.ms(clock.business_now())


async def list_roster(db: Db, provider_id: str, session_id: str) -> list[RosterEntry]:
    from app.domains.students.repo import blocks as blocks_repo
    from app.domains.students.service.blocks import provider_user_id

    rows: list[RosterRow] = await db.query(repo.ROSTER, [session_id, provider_id])
    session = await sched_sessions.get_session(db, session_id)
    started = session is not None and clock.ms(session["startsAt"]) <= clock.ms(clock.business_now())
    time_zone = await profile_svc.provider_time_zone(db, provider_id)
    scheduled = session is not None and session["status"] == "scheduled"
    room_to_admit = session is not None and max(session["capacity"], session["seatsTaken"] + 1) <= admit_max(session["kind"])
    waits, version = await cards_svc.roster_waits(db, session_id, session, rows)
    live = [r for r in rows if not _offer_dead(r["status"], waits[r["bookingId"]].get("offerExpiresAt"), started)]
    lookups = await _roster_lookups(db, session, live, scheduled, started, room_to_admit)
    entries = [_roster_entry(r, session, lookups, time_zone, scheduled, started, waits[r["bookingId"]], version) for r in live]
    if any(e["canRemind"] for e in entries):
        coach_user = await provider_user_id(db, provider_id)
        bookers = list({r["bookedByUserId"] for r in live})
        blocked = {b["payer"] for b in await db.query(blocks_repo.BLOCKED_PAYERS, [coach_user, provider_id, bookers])}
        for r, e in zip(live, entries, strict=True):
            if r["bookedByUserId"] in blocked:
                e["canRemind"] = False
                e["actions"]["remind"] = False
                e["allowed"] = [a for a in e["allowed"] if a != "remind"]
    return entries
