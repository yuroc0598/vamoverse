from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock, numbers, text
from app.core.db import Db
from app.core.text import fill
from app.domains.bookings.repo import invite_texts as repo
from app.domains.bookings.service import links, records, terms
from app.domains.bookings.service.booking_rule import rule_from
from app.domains.bookings.service.invite_helpers import cancel_entry_label, day_before_line, day_label, last_method, series_sessions
from app.domains.bookings.service.invite_helpers import suggested_method as suggested_method
from app.domains.bookings.service.series_span import all_cancelled_text, series_line, span_text
from app.domains.bookings.types import CancelShare
from app.domains.payments.service import core as pay_core
from app.domains.payments.service import direct as pay_direct
from app.domains.payments.service import payhow
from app.domains.schedule.service import sessions as sched_sessions
from app.shared import fees, format, time
from app.shared.names import first_name
from app.shared.pay_methods import collection_of
from app.shared.wording import BOOKING_COPY, INVITE_COPY, PAY_METHOD_LABELS

if TYPE_CHECKING:
    from app.domains.bookings.types import (
        BookedTexts,
        Booking,
        BookingCard,
        CancellationTerms,
        ConfirmAll,
        ConfirmTotals,
        InviteLabels,
        InvitePicker,
        InviteTexts,
        SaveCardOffer,
        SeriesCancels,
        SeriesSession,
        TimedPayOption,
    )
    from app.domains.payments.types import PayOption, SentClaim
    from app.domains.schedule.types import SessionView
    from app.shared.types import PayMethod


def confirm_all_totals(prices: list[int], method: PayMethod | None) -> ConfirmTotals:
    subtotal = sum(prices)
    fee = sum(fees.processing_fee_cents(p) for p in prices) if method == "card" else 0
    even = len(prices) > 0 and all(p == prices[0] for p in prices)
    return {
        "subtotalCents": subtotal,
        "feeCents": fee,
        "totalCents": subtotal + fee,
        "even": even,
        "unitCents": (prices[0] + (fees.processing_fee_cents(prices[0]) if method == "card" else 0)) if even else None,
    }


def _timing_text(booking: Booking, session: SessionView, soon: SeriesSession | None, soon_one: bool, single: bool, o: PayOption) -> str:
    window = format.window_text(rule_from(booking, session)["cancelWindowHours"])
    if soon is not None and not single:
        return fill(
            INVITE_COPY["cardNowRest"],
            date=time.format_date_time(soon["startsAt"], session["timezone"], {"weekday": None, "hour": None, "minute": None}),
            amount=format.format_money(o["totalCents"]),
            window=window,
        )
    if soon_one:
        return INVITE_COPY["pickerNow"]
    template = INVITE_COPY["pickerDayBeforeOne"] if single else INVITE_COPY["pickerDayBefore"]
    return fill(template, window=window)


def _retimed_options(
    pay_options: list[PayOption], weekly: bool, booking: Booking, session: SessionView, soon: SeriesSession | None, soon_one: bool, single: bool
) -> list[TimedPayOption]:
    out = []
    coach = first_name(session.get("providerName", ""))
    for o in pay_options:
        if weekly and o.get("method") == "card" and o.get("cardTiming") == "at_booking":
            out.append({**o, "cardTiming": "day_before", "timingText": _timing_text(booking, session, soon, soon_one, single, o)})
        elif o.get("method") in ("venmo", "zelle"):
            out.append({**o, "timingText": fill(INVITE_COPY["payBeforeEach"], coach=coach)})
        elif o.get("method") == "cash":
            out.append({**o, "timingText": INVITE_COPY["payAtCourt"]})
        else:
            out.append(o)
    return out


def _confirm_all_block(
    pay_options: list[TimedPayOption], invited: list[SeriesSession], preferred: PayMethod | None, labels: InviteLabels, date: str
) -> ConfirmAll | None:
    if len(invited) <= 1:
        return None
    prices = [i["priceCents"] for i in invited]
    totals = confirm_all_totals(prices, preferred)
    series = []
    for o in pay_options:
        t = confirm_all_totals(prices, o.get("method"))
        series.append(
            {
                "method": o.get("method"),
                "totalCents": t["totalCents"],
                "feeCents": t["feeCents"],
                "unitCents": t["unitCents"],
                "even": t["even"],
            }
        )
    return {
        "count": len(invited),
        "allLabel": fill(labels.get("all", ""), n=str(len(invited))),
        "oneLabel": fill(labels.get("one", ""), date=date),
        **totals,
        "method": preferred,
        "series": series,
    }


async def invite_texts(db: Db, booking: Booking, session: SessionView, labels: InviteLabels) -> InviteTexts:
    weekly = await records.is_weekly(db, booking.get("offeringId"))
    invited = await series_sessions(db, booking, "invited")
    n = len(invited)
    date = day_label(session)
    window_ms = rule_from(booking, session)["cancelWindowHours"] * 3_600_000
    now_ms = clock.ms(clock.business_now())
    soon = next(
        (i for i in invited if clock.ms(i["startsAt"]) - now_ms <= window_ms),
        None,
    )
    single = n <= 1
    soon_one = single and clock.ms(session["startsAt"]) - now_ms <= window_ms

    pay_options = _retimed_options(
        payhow.pay_options_for(**{**records.payable_kwargs(session), "price_cents": booking.get("priceCents", 0)}),
        weekly,
        booking,
        session,
        soon,
        soon_one,
        single,
    )
    has_card = bool(await pay_core.default_payment_method(db, booking.get("bookedByUserId", "")))
    card_option = any(o.get("method") == "card" and o.get("cardTiming") != "at_booking" for o in pay_options)
    preferred = await last_method(db, booking, pay_options)
    confirm_all = _confirm_all_block(pay_options, invited, preferred, labels, date)
    save_card: SaveCardOffer | None = (
        {
            "allLabel": fill(INVITE_COPY["saveConfirmAll"], n=str(max(n, 1))),
            "oneLabel": fill(INVITE_COPY["saveConfirmOne"], date=date),
        }
        if card_option and not has_card
        else None
    )
    invite: InvitePicker = {
        "payOptions": pay_options,
        "preferredMethod": preferred,
        "payTitle": INVITE_COPY["howPay"],
        "seriesText": series_line(invited, session["timezone"], booking.get("priceCents", 0)) if n > 1 else None,
        "saveCard": save_card,
    }
    return {"invite": invite, "confirmAll": confirm_all}


async def booked_texts(db: Db, booking: Booking, session: SessionView) -> BookedTexts:
    if booking.get("status") == "cancelled":
        rows = await db.query(repo.INVITE_WITHDRAWN, [booking.get("id")])
        if rows and rows[0].get("w"):
            coach = text.split_words(text.trim(session.get("providerName", "")))
            coach_first = coach[0] if coach else session.get("providerName", "")
            return {
                "summaryText": fill(BOOKING_COPY["inviteWithdrawn"], coach=coach_first),
                "headerText": None,
                "seriesWaiting": None,
            }
    if booking.get("status") in ("cancelled", "late_cancelled") and booking.get("offeringId") and booking.get("playerId"):
        together = await db.query(repo.TOGETHER_CANCELLED, [booking.get("offeringId"), booking.get("playerId"), booking.get("id")])
        return {
            "summaryText": all_cancelled_text(together, session["timezone"]) if len(together) > 1 else None,
            "headerText": None,
            "seriesWaiting": None,
        }
    if booking.get("status") != "confirmed":
        return {"summaryText": None, "headerText": None, "seriesWaiting": None}
    waiting = await series_sessions(db, booking, "invited")
    confirmed = await series_sessions(db, booking, "confirmed")
    summary: str | None = None
    if len(confirmed) > 1:
        spanned = span_text(confirmed, session["timezone"])
        coach = first_name(session.get("providerName", ""))
        pay_method = booking.get("payMethod")
        how = "in cash" if pay_method == "cash" else (f"by {PAY_METHOD_LABELS[pay_method]}" if pay_method and pay_method != "card" else None)
        if booking.get("paymentStatus") == "due" and how:
            pay = fill(INVITE_COPY["payBefore"], coach=coach, how=how)
            pay = f" {pay}"
        elif booking.get("payMethod") == "card" and booking.get("cardTiming") == "day_before":
            pay = f" {await day_before_line(db, booking, session, confirmed)}"
        elif booking.get("payMethod") == "card" and booking.get("cardTiming") == "after_session":
            pay = f" {INVITE_COPY['cardAfter']}"
        else:
            pay = ""
        gone = await db.query(
            repo.CONFIRMED_GONE,
            [
                booking.get("offeringId"),
                booking.get("playerId"),
                confirmed[0]["startsAt"],
                confirmed[-1]["startsAt"],
                session["timezone"],
            ],
        )
        with_gone = (
            f"{spanned['range']} {fill(INVITE_COPY['bookedCancelled'], dates=time.dates_list([g['startsAt'] for g in gone], session['timezone']))}"
            if gone
            else spanned["range"]
        )
        summary = (
            fill(INVITE_COPY["booked"], n=str(len(confirmed)), days=spanned["days"], range=with_gone, price=format.format_money(booking.get("priceCents", 0)))
            + pay
        )
    header = (
        fill(INVITE_COPY["bookedHeader"], n=str(len(confirmed)))
        if len(confirmed) > 1 and booking.get("payMethod") == "card" and booking.get("cardTiming") == "day_before"
        else None
    )
    return {
        "summaryText": summary,
        "headerText": header,
        "seriesWaiting": (
            {
                "text": INVITE_COPY["waitingOne"] if len(waiting) == 1 else fill(INVITE_COPY["waitingMany"], n=str(len(waiting))),
                "nextBookingId": waiting[0]["id"],
                "nextToken": links.booking_token(waiting[0]["id"]),
                "nextLabel": INVITE_COPY["openNext"],
            }
            if waiting
            else None
        ),
    }


async def _cancel_share(db: Db, entry_id: str) -> tuple[Booking, SessionView, SentClaim | None, BookingCard, CancellationTerms]:
    rows = await db.query(repo.BOOKING_BY_ID, [entry_id])
    b = rows[0]
    s = await sched_sessions.get_session(db, b["sessionId"])
    assert s is not None
    claim = pay_direct.sent_claim_of(b)
    money = await terms.booking_card(db, b["id"])
    found = terms.cancellation_terms(
        b,
        s,
        clock.ms(clock.business_now()),
        by_provider=False,
        claim=claim,
        card_cents=money["cardCents"],
        card_fee_cents=money.get("cardFeeCents"),
    )
    return b, s, claim, money, found


def _cancel_shares(b: Booking, s: SessionView, claim: SentClaim | None, money: BookingCard, found: CancellationTerms) -> list[tuple[str, int]]:
    if claim:
        return [(f"claim:{claim['amountCents']}", found["claimBackCents"])]
    card = money["cardCents"]
    out: list[tuple[str, int]] = []
    if card:
        out.append(("card", found["refundCents"] + (money["cardFeeCents"] if found["refundCents"] >= card else 0)))
    if b.get("paymentStatus") == "paid":
        return out
    if found["outsideBackCents"] + found["claimBackCents"] > 0:
        out.append(("outside", found["outsideBackCents"] + found["claimBackCents"]))
    elif found["returnCredit"]:
        out.append(("package", 0))
    elif b.get("paymentStatus") in ("due", "charging") and found["late"]:
        fee = numbers.round_half_up(b["priceCents"] * rule_from(b, s)["lateCancelFeePct"] / 100)
        kind = "lateCard" if collection_of(pay_method=b.get("payMethod"), card_timing=b.get("cardTiming")) == "card_after" else "lateAsk"
        out.append((kind, fee))
    else:
        out.append(("nothing", 0))
    return out


def _cancel_line_text(kind: str, group: CancelShare, session: SessionView, coach: str, how: str, claim_info: SentClaim | None) -> str:
    if kind.startswith("claim:") and claim_info:
        scaled: SentClaim = {
            "method": claim_info["method"],
            "at": claim_info["at"],
            "amountCents": claim_info["amountCents"] * len(group["dates"]),
            "backCents": claim_info["backCents"],
            "checkId": claim_info["checkId"],
        }
        return pay_direct.claim_preview_text(session["providerName"], scaled, group["cents"])
    if kind == "card":
        return fill(INVITE_COPY["cancelCardBack"], amount=format.format_money(group["cents"]))
    if kind == "outside":
        return fill(INVITE_COPY["cancelOutsideBack"], coach=coach, amount=format.format_money(group["cents"]), how=how)
    if kind == "package":
        return fill(INVITE_COPY["cancelPackageBack"], n=str(len(group["dates"])))
    if kind == "lateCard":
        return fill(INVITE_COPY["cancelLateCard"], amount=format.format_money(group["cents"]))
    if kind == "lateAsk":
        return fill(INVITE_COPY["cancelLateAsk"], coach=coach, amount=format.format_money(group["cents"]))
    return INVITE_COPY["cancelNothing"]


def _cancel_confirm_text(
    ids: list[SeriesSession], groups: dict[str, CancelShare], session: SessionView, coach: str, how: str, claim_info: SentClaim | None
) -> str:
    if len(groups) > 1:
        lines = [
            f"{time.dates_list(g['dates'], session['timezone'])}: "
            f"{INVITE_COPY['cancelNothingPlain'] if kind == 'nothing' else _cancel_line_text(kind, g, session, coach, how, claim_info)}"
            for kind, g in groups.items()
        ]
    else:
        lines = [_cancel_line_text(kind, g, session, coach, how, claim_info) for kind, g in groups.items()]
    return " ".join(
        [
            fill(INVITE_COPY["cancelAllConfirm"], n=str(len(ids))),
            *lines,
            fill(INVITE_COPY["cancelTold"], coach=coach),
        ]
    )


async def _cancel_dates_confirm(db: Db, entries: list[SeriesSession], session: SessionView, coach: str, how: str) -> str:
    lines = []
    for entry in sorted(entries, key=lambda e: (e["startsAt"], e["id"])):
        b, s, claim, money, found = await _cancel_share(db, entry["id"])
        parts = []
        for kind, cents in _cancel_shares(b, s, claim, money, found):
            if kind == "card":
                parts.append(fill(INVITE_COPY["cancelDateCardBack"], amount=format.format_money(cents)))
            else:
                one = CancelShare({"dates": [s["startsAt"]], "cents": cents})
                parts.append(_cancel_line_text(kind, one, session, coach, how, claim))
        lines.append(f"{day_label(s)}: {' '.join(parts)}")
    return " ".join(lines)


async def series_cancel_texts(db: Db, booking: Booking, session: SessionView) -> SeriesCancels:
    if booking.get("status") != "confirmed" or not booking.get("offeringId") or not booking.get("playerId"):
        return {"cancelLabel": None, "cancelAll": None}
    ids = await series_sessions(db, booking, "confirmed")
    if len(ids) < 2:
        return {"cancelLabel": None, "cancelAll": None}
    coach = first_name(session.get("providerName", ""))
    pay_method = booking.get("payMethod")
    how = " in cash" if pay_method == "cash" else " by Venmo" if pay_method == "venmo" else " by Zelle" if pay_method == "zelle" else ""
    groups: dict[str, CancelShare] = {}
    claim_info: SentClaim | None = None
    for entry in ids:
        b, s, claim, money, found = await _cancel_share(db, entry["id"])
        for kind, cents in _cancel_shares(b, s, claim, money, found):
            group = groups.get(kind)
            if group is None:
                group = CancelShare({"dates": [], "cents": 0})
                groups[kind] = group
            group["dates"].append(s["startsAt"])
            group["cents"] += cents
        if claim:
            claim_info = claim
    confirm = _cancel_confirm_text(ids, groups, session, coach, how, claim_info)
    mates = await db.query(repo.SERIES_PLAYERS, [booking.get("offeringId"), booking.get("bookedByUserId"), clock.business_now()])
    per_player = []
    all_entries: list[SeriesSession] = []
    included: list[dict] = []
    for mate in mates:
        mine = await db.query(repo.SERIES_SESSIONS, [booking.get("offeringId"), mate["id"], "confirmed", clock.business_now()])
        if not mine:
            continue
        all_entries.extend(mine)
        included.append(mate)
        per_player.append(
            {
                "playerIds": [mate["id"]],
                "label": cancel_entry_label([mate["name"]], len(mine), mate["userId"] == booking.get("bookedByUserId")),
                "confirm": await _cancel_dates_confirm(db, mine, session, coach, how),
            }
        )
    if len(included) > 1:
        per_player.append(
            {
                "playerIds": [m["id"] for m in included],
                "label": cancel_entry_label([m["name"] for m in included], len(all_entries), False),
                "confirm": await _cancel_dates_confirm(db, all_entries, session, coach, how),
            }
        )
    return {
        "cancelLabel": fill(INVITE_COPY["cancelOne"], date=day_label(session)),
        "cancelAll": {
            "label": fill(INVITE_COPY["cancelAll"], n=str(len(ids))),
            "count": len(ids),
            "confirm": confirm,
            "perPlayer": per_player,
        },
    }


async def series_booking_ids(db: Db, booking: Booking) -> list[str]:
    return [r["id"] for r in await series_sessions(db, booking, "confirmed")]
