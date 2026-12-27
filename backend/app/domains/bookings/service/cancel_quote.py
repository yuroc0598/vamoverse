from __future__ import annotations

from datetime import timedelta
from hashlib import sha256
from typing import TYPE_CHECKING, Literal

from app.core import clock
from app.core import json as codec
from app.core.db import Db, maybe_one
from app.domains.bookings.repo import cancelling as repo
from app.domains.bookings.repo import move_requests as move_repo
from app.domains.bookings.repo.invite_texts import PLAYER_BIRTHS
from app.domains.bookings.service.booking_rule import rule_from
from app.domains.bookings.service.records import as_dt, pct
from app.domains.bookings.service.terms import booking_card
from app.domains.payments.service.direct import claim_for, sent_claim_of
from app.domains.payments.service.orders import money_back_for_spots, quote_spot_refund, with_sums
from app.shared.fees import processing_fee_cents
from app.shared.pay_methods import direct_method_or_cash

if TYPE_CHECKING:
    from app.domains.bookings.types import Booking, CancelAll, CancelledInfo, CancelMoney, CancelQuote, CancelQuotePlayer
    from app.domains.payments.service.orders import BackLineInput, MoneyBack
    from app.domains.payments.types import SentClaim
    from app.domains.schedule.types import SessionView


def _cutoff_ms(session: SessionView) -> int:
    return clock.ms(as_dt(session["startsAt"])) - int(session["cancelWindowHours"] * 3_600_000)


def quote_version(total_cents: int, refund_cents: int, terms: str, deadline_ms: int | None) -> str:
    return sha256(codec.text([total_cents, refund_cents, terms, deadline_ms]).encode()).hexdigest()


def with_series(quote: CancelQuote, every_date: CancelAll | None) -> CancelQuote:
    if every_date is None:
        return quote
    shown = codec.text([every_date["confirm"], [player["confirm"] for player in every_date["perPlayer"]]])
    return {**quote, "version": f"{quote['version']}.{sha256(shown.encode()).hexdigest()}"}


def _card_fee(booking: Booking, card_fee_cents: int | None) -> int:
    if card_fee_cents is not None:
        return card_fee_cents
    share = booking.get("feeShareCents")
    if share is not None:
        return share
    return processing_fee_cents(booking["priceCents"])


async def _back_line(
    db: Db, booking: Booking, session: SessionView, late_fee: int, card_fee: int, *, claim: SentClaim | None = None, claim_live: bool = True
) -> BackLineInput:
    price = booking["priceCents"]
    pay_method = booking["payMethod"]
    method = None if pay_method == "card" else pay_method
    if booking["paymentStatus"] == "paid":
        if late_fee:
            return {"priceCents": price - late_fee, "cardFeeCents": 0, "way": "card", "method": None, "lessons": 0}
        return {"priceCents": price, "cardFeeCents": card_fee, "way": "card", "method": None, "lessons": 0}
    if booking["paymentStatus"] == "credit":
        if late_fee:
            return {"priceCents": 0, "cardFeeCents": 0, "way": "nothing", "method": None, "lessons": 0}
        return {"priceCents": 0, "cardFeeCents": 0, "way": "prepaid", "method": None, "lessons": 1}
    if claim_live:
        rows = await claim_for(db, "bookings", booking["id"])
        claim = sent_claim_of(rows) if rows else None
    if claim:
        kept = pct(claim["amountCents"], session["lateCancelFeePct"]) if late_fee else 0
        claim_method = claim["method"]
        return {
            "priceCents": claim["amountCents"] - kept,
            "cardFeeCents": 0,
            "way": "if_arrived",
            "method": None if claim_method == "card" else claim_method,
            "lessons": 0,
        }
    if booking["paymentStatus"] == "paid_external":
        card_cents = (await booking_card(db, booking["id"]))["cardCents"]
        if card_cents > 0:
            return {"priceCents": min(price - late_fee, card_cents), "cardFeeCents": 0, "way": "card", "method": None, "lessons": 0}
        return {"priceCents": price - late_fee, "cardFeeCents": 0, "way": "coach_sends", "method": direct_method_or_cash(method), "lessons": 0}
    if booking["paymentStatus"] in ("due", "charging", "failed"):
        if booking["payMethod"] is None or booking["payMethod"] == "card":
            return {"priceCents": price, "cardFeeCents": 0, "way": "not_charged", "method": None, "lessons": 0}
        return {"priceCents": max(0, price - late_fee), "cardFeeCents": 0, "way": "off_bill", "method": method, "lessons": 0}
    return {"priceCents": 0, "cardFeeCents": 0, "way": "nothing", "method": None, "lessons": 0}


async def _spot_money(
    db: Db,
    booking: Booking,
    held: SessionView,
    now: int,
    *,
    late_override: bool | None = None,
    claim: SentClaim | None = None,
    claim_live: bool = True,
    card_fee_cents: int | None = None,
) -> tuple[CancelMoney, BackLineInput]:
    session: SessionView = {**held, **rule_from(booking, held)}
    prepaid = booking["paymentStatus"] == "credit"
    late = (
        late_override
        if late_override is not None
        else (
            not booking.get("movedByCoach")
            and booking["status"] == "confirmed"
            and session["lateCancelFeePct"] > 0
            and clock.past_cutoff(now, _cutoff_ms(session))
        )
    )
    if booking.get("movedByCoach"):
        free_until = as_dt(session["startsAt"])
        free_because = "coach_moved"
    elif session["lateCancelFeePct"] <= 0:
        free_until = as_dt(session["startsAt"])
        free_because = "no_fee"
    else:
        free_until = as_dt(session["startsAt"]) - timedelta(hours=session["cancelWindowHours"])
        free_because = "rule" if not late else None
    late_fee = pct(booking["priceCents"], session["lateCancelFeePct"]) if late else 0
    card_fee = card_fee_cents if card_fee_cents is not None else _card_fee(booking, (await booking_card(db, booking["id"]))["cardFeeCents"])
    if claim_live:
        claim_rows = await claim_for(db, "bookings", booking["id"])
        claim = sent_claim_of(claim_rows) if claim_rows else None
    paid = claim["amountCents"] if claim else booking["priceCents"] if booking["paymentStatus"] in ("paid", "paid_external") else 0
    kept = card_fee if late and booking["paymentStatus"] == "paid" else 0
    line = await _back_line(db, booking, session, late_fee, card_fee, claim=claim, claim_live=False)
    scheduled = await maybe_one(db, move_repo.SCHEDULED_CHARGE, [booking["id"]])
    money: CancelMoney = {
        "freeUntil": free_until,
        "freeBecause": free_because,
        "windowHours": int(session["cancelWindowHours"]),
        "feePercent": session["lateCancelFeePct"],
        "started": clock.ms(as_dt(session["startsAt"])) <= now,
        "paidCents": paid,
        "chargedCents": paid + (card_fee if booking["paymentStatus"] == "paid" else 0),
        "owedCents": booking["priceCents"],
        "lateFeeCents": 0 if prepaid else late_fee,
        "cardFeeKeptCents": kept,
        "prepaidUsed": prepaid and late,
        "chargeAt": free_until if scheduled is not None else None,
        "remainingBillCents": None,
        "reportedCents": claim["amountCents"] if claim else None,
        "back": money_back_for_spots([line]),
    }
    return with_sums(money, 0 if claim else money.get("chargedCents", paid)), line


def _merge_back_lines(lines: list[BackLineInput]) -> list[BackLineInput]:
    merged: dict[tuple[str, str | None], BackLineInput] = {}
    for line in lines:
        key = (line["way"], line["method"])
        slot = merged.get(key)
        if slot is None:
            merged[key] = {**line}
        else:
            slot["priceCents"] += line["priceCents"]
            slot["cardFeeCents"] += line["cardFeeCents"]
            slot["lessons"] += line["lessons"]
    return list(merged.values())


async def _together_back(db: Db, cards: list[tuple[str, BackLineInput]], rest: list[BackLineInput], order_id: str | None, leaving_ids: list[str]) -> MoneyBack:
    bare = [line for _, line in cards]
    if len(cards) < 2 or not order_id:
        return money_back_for_spots(_merge_back_lines([*bare, *rest]))
    spots = await db.query(repo.ORDER_PRICED_SPOTS, [order_id])
    if len(spots) < 2:
        return money_back_for_spots(_merge_back_lines([*bare, *rest]))
    by_id = dict(cards)
    prices = [s["priceCents"] for s in spots]
    shares = [s["feeShareCents"] if s["feeShareCents"] is not None else processing_fee_cents(s["priceCents"]) for s in spots]
    paid_total = sum(price + share for price, share in zip(prices, shares, strict=True))
    leaving = [i for i, s in enumerate(spots) if s["id"] in leaving_ids]
    quoted = quote_spot_refund(prices, shares, paid_total, leaving)
    capped: list[BackLineInput] = []
    for i in leaving:
        part = quoted["perSpot"][i]
        own = by_id.get(spots[i]["id"])
        price_back = min(part["priceCents"], part["refundCents"], own["priceCents"] if own else part["priceCents"])
        fee_back = min(part["refundCents"] - price_back, own["cardFeeCents"] if own else part["refundCents"] - price_back)
        capped.append({"priceCents": price_back, "cardFeeCents": fee_back, "way": "card", "method": None, "lessons": 0})
    return money_back_for_spots(_merge_back_lines([*capped, *rest]))


async def build_cancel_quote(db: Db, session: SessionView, bookings: list[Booking], self_player_id: str | None = None) -> CancelQuote:
    now = clock.ms(clock.business_now())
    pids = [b["playerId"] for b in bookings if b["playerId"]]
    births = {r["id"]: r["birth"] for r in await db.query(PLAYER_BIRTHS, [pids])} if pids else {}
    ordered = sorted(bookings, key=lambda b: (births.get(b["playerId"] or "") is None, births.get(b["playerId"] or "") or 0, b["playerName"]))
    players: list[CancelQuotePlayer] = []
    terms: list[str] = []
    deadlines: list[int] = []
    paired: list[tuple[str, BackLineInput]] = []
    for booking in ordered:
        money, line = await _spot_money(db, booking, session, now)
        paired.append((booking["id"], line))
        players.append(
            {
                "playerId": booking["playerId"] or "",
                "name": booking["playerName"],
                "bookingId": booking["id"],
                "isSelf": self_player_id is not None and booking["playerId"] == self_player_id,
                "money": money,
            }
        )
        free_ms = clock.ms(money["freeUntil"]) if money["freeUntil"] else ""
        charge_ms = ""
        if money["chargeAt"]:
            charge_ms = "due" if clock.ms(money["chargeAt"]) <= now else clock.ms(money["chargeAt"])
        edge = f"{money['freeBecause']}:{money['lateFeeCents']}:{money['prepaidUsed']}:{money.get('reportedCents') or 0}"
        terms.append(
            f"{booking['playerId']}:{booking['status']}:{booking['paymentStatus']}:{free_ms}:{money['back']['totalCents']}:{booking['priceCents']}:{money['windowHours']}:{money['feePercent']}:{money['started']}:{charge_ms}:{edge}"
        )
        if money["freeUntil"]:
            deadlines.append(clock.ms(money["freeUntil"]))
    order_id = ordered[0].get("orderId") if ordered and all(b.get("orderId") == ordered[0].get("orderId") for b in ordered) else None
    together: CancelMoney | None = None
    if len(players) > 1:
        first_free: list[Literal["rule", "no_fee", "coach_moved"] | None] = [p["money"]["freeBecause"] for p in players]
        cards = [(bid, line) for bid, line in paired if line["way"] == "card"]
        rest = [line for _, line in paired if line["way"] != "card"]
        raw_back = await _together_back(db, cards, rest, order_id, [b["id"] for b in ordered])
        free_because: Literal["rule", "no_fee", "coach_moved"] | None = first_free[0] if all(f == first_free[0] for f in first_free) else None
        together = {
            "freeUntil": min((p["money"]["freeUntil"] for p in players if p["money"]["freeUntil"]), default=None),
            "freeBecause": free_because,
            "windowHours": players[0]["money"]["windowHours"],
            "feePercent": max(p["money"]["feePercent"] for p in players),
            "started": players[0]["money"]["started"],
            "paidCents": sum(p["money"]["paidCents"] for p in players),
            "chargedCents": sum(p["money"].get("chargedCents") or 0 for p in players),
            "owedCents": sum(p["money"]["owedCents"] for p in players),
            "lateFeeCents": sum(p["money"]["lateFeeCents"] for p in players),
            "cardFeeKeptCents": sum(p["money"]["cardFeeKeptCents"] for p in players),
            "prepaidUsed": any(p["money"]["prepaidUsed"] for p in players),
            "chargeAt": min((p["money"]["chargeAt"] for p in players if p["money"]["chargeAt"]), default=None),
            "remainingBillCents": None,
            "reportedCents": sum(p["money"].get("reportedCents") or 0 for p in players) or None,
            "back": raw_back,
        }
        together = with_sums(together, sum(p["money"].get("receivedCents", 0) for p in players))
    amounts = together or (players[0]["money"] if players else None)
    total = (amounts["paidCents"] + amounts["cardFeeKeptCents"] + amounts["lateFeeCents"]) if amounts else 0
    refund = amounts["back"]["totalCents"] if amounts else 0
    summary = f"{clock.ms(as_dt(session['startsAt']))}|{';'.join(terms)}"
    deadline = min(deadlines) if deadlines else None
    version = quote_version(total, refund, summary, deadline)
    return {"version": version, "players": players, "together": together}


def _as_pre_cancel(booking: Booking) -> Booking:
    status = booking["paymentStatus"]
    if status == "refunded":
        status = "credit" if booking.get("packagePurchaseId") else "paid"
    elif status == "none":
        status = "due"
    return {**booking, "paymentStatus": status} if status != booking["paymentStatus"] else booking


async def cancelled_info_for(db: Db, booking: Booking, session: SessionView, access: str) -> CancelledInfo | None:
    if booking.get("status") not in ("cancelled", "late_cancelled"):
        return None
    late = booking["status"] == "late_cancelled"
    rule = rule_from(booking, session)
    fee = pct(booking["priceCents"], rule["lateCancelFeePct"]) if late and booking["paymentStatus"] != "credit" else 0
    cents = booking.get("cancelReportedCents")
    method = booking.get("cancelReportedMethod")
    snap: SentClaim | None = (
        {"method": method, "at": booking.get("cancelledAt") or clock.business_now(), "amountCents": cents, "backCents": 0, "checkId": None}
        if cents is not None and method
        else None
    )
    share = booking.get("feeShareCents")
    _, line = await _spot_money(
        db,
        _as_pre_cancel(booking),
        session,
        clock.ms(clock.business_now()),
        late_override=late,
        claim=snap,
        claim_live=False,
        card_fee_cents=share if share is not None else processing_fee_cents(booking["priceCents"]),
    )
    if line["way"] in ("not_charged", "off_bill"):
        nothing: BackLineInput = {"priceCents": 0, "cardFeeCents": 0, "way": "nothing", "method": None, "lessons": 0}
        line = nothing
    paid_price = paid_fee = None
    if booking.get("payMethod") == "card" and booking["paymentStatus"] in ("paid", "refunded"):
        paid_price = booking["priceCents"]
        share = booking.get("feeShareCents")
        paid_fee = share if share is not None else processing_fee_cents(booking["priceCents"])
    dropped_row = await maybe_one(db, repo.DROPPED_CHARGE, [booking["id"]])
    dropped_at = (dropped_row or {}).get("chargeAt")
    if dropped_at is None and booking.get("paymentStatus") == "none" and booking["priceCents"] > 0 and booking.get("payMethod") == "card":
        starts = as_dt(session["startsAt"])
        if booking.get("cardTiming") == "day_before":
            dropped_at = starts - timedelta(hours=rule["cancelWindowHours"])
        elif booking.get("cardTiming") == "after_session" and session.get("endsAt"):
            dropped_at = as_dt(session["endsAt"]) + timedelta(hours=2)
    by_id = booking.get("cancelledByUserId")
    by: Literal["coach", "family"] | None = (
        "coach" if by_id is not None and by_id == session.get("providerUserId") else ("family" if by_id is not None else None)
    )
    info: CancelledInfo = {
        "at": booking.get("cancelledAt"),
        "by": by,
        "reasonKey": booking.get("cancelReasonKey") or session.get("cancelReasonKey"),
        "note": booking.get("cancelNote") or session.get("cancelNote"),
        "lateFeeCents": fee,
        "reportedCents": cents,
        "reportedMethod": method,
        "paidPriceCents": paid_price,
        "paidCardFeeCents": paid_fee,
        "droppedChargeAt": dropped_at,
        "back": money_back_for_spots([line]),
    }
    if access == "provider":
        info["paidPriceCents"] = None
        info["paidCardFeeCents"] = None
        info["droppedChargeAt"] = None
    return info
