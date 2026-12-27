from __future__ import annotations

from datetime import timedelta
from typing import TYPE_CHECKING, TypedDict

from app.core import clock
from app.core.db import Db, maybe_one
from app.core.numbers import round_half_up
from app.domains.events.repo import parts as parts_repo
from app.domains.events.repo import whole_fee as repo
from app.domains.events.repo import withdrawals as wd_repo
from app.domains.events.repo.waitlist import HELD_ORDER
from app.domains.events.service import day_asks as day_asks_svc
from app.domains.events.service import day_outcomes as outcomes_svc
from app.domains.events.service import spot_fees as spot_fees_svc
from app.domains.events.service.day_moved import day_move_info
from app.domains.events.service.money_back import card_back_words
from app.domains.events.service.pairing import on_entry_closing
from app.domains.events.service.refunds import refund_first_starts_at, refund_pct_for, refund_settings_for
from app.domains.events.service.registration_records import cancel_pending_checkouts, get_registration, no_effects, notify_booker, notify_hosts
from app.domains.events.service.waitlist import promote_event_waitlist
from app.domains.payments.service.direct import claim_frees, sent_claim_of
from app.domains.payments.service.orders import reshare_order
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.time import format_date_time

if TYPE_CHECKING:
    from app.domains.events.types import CancelTermsFull, ClosedRefund, DayFeeLine, EventRow, RefundMade, RegistrationCancelOutcome, RegistrationRow, Settled


class WholeFee(TypedDict):
    lines: list[DayFeeLine]
    totalFee: int
    comesOff: int
    basis: int
    started: bool
    pct: int


def simulate_whole_fee(
    days: list[DayFeeLine],
    bill_basis: int,
    per_day: int | None,
    pct: int,
    started: bool,
    pct_by_day: dict[str, int] | None = None,
    started_ids: frozenset[str] | None = None,
    full_back: bool = False,
) -> WholeFee:
    overrides = pct_by_day or {}
    begun = started_ids or frozenset()
    lines: list[DayFeeLine] = []
    value, active = bill_basis, len(days)
    for day in days:
        share = per_day if per_day is not None else round_half_up(value / max(1, active))
        if full_back:
            fee = 0
        elif day["dayId"] in begun:
            fee = share
        else:
            back = round_half_up(share * overrides.get(day["dayId"], pct) / 100)
            fee = max(0, share - back)
        lines.append(
            {
                "dayId": day["dayId"],
                "day": day["day"],
                "shareCents": share,
                "feeCents": fee,
                "cardFeeCents": None,
                "freeUntil": day["freeUntil"],
            }
        )
        value = max(0, value - share)
        active -= 1
    total = sum(line["feeCents"] for line in lines)
    return {
        "lines": lines,
        "totalFee": total,
        "comesOff": sum(line["shareCents"] - line["feeCents"] for line in lines),
        "basis": bill_basis,
        "started": started,
        "pct": pct,
    }


def bill_basis(reg: RegistrationRow) -> int:
    if reg["status"] == "confirmed" and reg["paymentStatus"] in ("due", "failed"):
        return reg["balanceDueCents"] if reg["balanceDueCents"] is not None else reg["priceCents"]
    return reg["priceCents"]


async def whole_fee_for(t: Db, event: EventRow, reg: RegistrationRow, full_back: bool = False, basis: int | None = None) -> WholeFee:
    rows = await t.query(repo.COVERED_SCHEDULED, [event["id"], reg["dayIds"]])
    moved: dict[str, int] = {}
    for row in rows:
        info = await day_move_info(t, row["id"], reg["id"])
        if info["movedByCoach"]:
            moved[row["id"]] = 100
    first = await refund_first_starts_at(t, event, reg)
    full_days, late_pct = refund_settings_for(event, reg)
    until = first - timedelta(days=full_days) if first is not None and late_pct < 100 else first
    days: list[DayFeeLine] = [
        {
            "dayId": row["id"],
            "day": format_date_time(row["startsAt"], event["timezone"], {"hour": None, "minute": None}),
            "shareCents": 0,
            "feeCents": 0,
            "cardFeeCents": None,
            "freeUntil": row["startsAt"] if row["id"] in moved else until,
        }
        for row in rows
    ]
    pct = refund_pct_for(event, first, reg=reg)
    started = first is not None and clock.ms(first) <= clock.ms(clock.business_now())
    kept_rows = await t.query(parts_repo.KEPT_FOR_REG, [reg["id"]])
    day_value = max(0, (bill_basis(reg) if basis is None else basis) - sum(row["kept"] for row in kept_rows))
    now = clock.ms(clock.business_now())
    begun = frozenset(row["id"] for row in rows if clock.ms(row["startsAt"]) <= now)
    sim = simulate_whole_fee(days, day_value, reg["perDayCents"], pct, started, moved or None, begun, full_back)
    for line in sim["lines"]:
        line["cardFeeCents"] = await spot_fees_svc.stored_day_fee(t, reg["id"], line["dayId"])
    return sim


async def free_days_card_fee(t: Db, event: EventRow, reg: RegistrationRow) -> int:
    sim = await whole_fee_for(t, event, reg, basis=reg["priceCents"])
    return sum(line["cardFeeCents"] or 0 for line in sim["lines"] if line["feeCents"] == 0)


async def late_fee_for(t: Db, event: EventRow, reg: RegistrationRow) -> int | None:
    sim = await whole_fee_for(t, event, reg, basis=reg["priceCents"])
    return (reg.get("keptFeeCents") or 0) + sim["totalFee"] if sim["lines"] else None


async def record_coach_whole_close(t: Db, event: EventRow, reg: RegistrationRow, registration_id: str, closed: ClosedRefund) -> None:
    sim = await whole_fee_for(t, event, reg, full_back=True)
    days = [{"dayId": line["dayId"], "shareBack": line["shareCents"], "feeShare": line["cardFeeCents"] or 0, "feeKept": 0} for line in sim["lines"]]
    rows = outcomes_svc.split_whole(days, closed["baseCents"], closed["refundedCents"], closed["directBackCents"])
    await outcomes_svc.record(t, registration_id, "coach", rows)


async def record_family_day_cancel(t: Db, reg_id: str, day_id: str, fee_kept: int, settled: Settled) -> None:
    if fee_kept:
        await t.query(parts_repo.RECORD_KEPT, [reg_id, day_id, fee_kept])
    await outcomes_svc.record(
        t,
        reg_id,
        "family",
        [{"dayId": day_id, "late": fee_kept > 0, "fee": fee_kept, "card": settled["refundedCents"], "outside": settled["outsideBackCents"]}],
    )


async def record_family_whole_cancel(t: Db, event: EventRow, reg: RegistrationRow, registration_id: str, refunded: RefundMade, terms: CancelTermsFull) -> None:
    sim = await whole_fee_for(t, event, reg)
    if not sim["lines"]:
        return
    days = []
    for line in sim["lines"]:
        days.append(
            {
                "dayId": line["dayId"],
                "shareBack": line["shareCents"] - line["feeCents"],
                "feeShare": await spot_fees_svc.stored_day_fee(t, registration_id, line["dayId"]) or 0,
                "feeKept": line["feeCents"],
            }
        )
    rows = outcomes_svc.split_whole(days, refunded["cents"], refunded["backCents"], terms["outsideBackCents"])
    await outcomes_svc.record(t, registration_id, "family", rows)


async def close_with_fee(t: Db, event: EventRow, reg: RegistrationRow, registration_id: str, sim: WholeFee, note: str | None) -> RegistrationCancelOutcome:
    kept_old = sum(row["kept"] for row in await t.query(parts_repo.KEPT_FOR_REG, [registration_id]))
    total_fee = kept_old + sim["totalFee"]
    effects = no_effects()
    await day_asks_svc.settle_asks(t, effects, event["id"], reg["dayIds"])
    claim = sent_claim_of(reg)
    back_new = claim_frees(claim, total_fee)
    await t.query(wd_repo.FEE_CLOSE_UPDATE, [registration_id, total_fee])
    for line in sim["lines"]:
        if line["feeCents"]:
            await t.query(parts_repo.RECORD_KEPT, [registration_id, line["dayId"], line["feeCents"]])
    await outcomes_svc.record(
        t,
        registration_id,
        "family",
        [{"dayId": line["dayId"], "late": line["feeCents"] > 0, "fee": line["feeCents"], "card": 0, "outside": 0} for line in sim["lines"]],
    )
    if back_new:
        await t.query(wd_repo.DAY_SENT_BACK_BUMP, [registration_id, back_new])
    if claim:
        from app.domains.payments.service.claim_checks import open_claim_check

        await open_claim_check(
            t,
            {
                "providerId": reg["providerId"],
                "target": {"registrationId": registration_id},
                "claimCents": claim["amountCents"],
                "method": claim["method"],
                "claimedAt": claim["at"],
                "backCents": back_new,
                "beforeCents": claim["backCents"],
                "overCents": claim["overCents"],
                "reason": "Late fee after cancelling.",
            },
        )
    checkouts = await cancel_pending_checkouts(t, registration_id)
    if checkouts:
        effects["checkouts"] = checkouts
    order_row = await maybe_one(t, HELD_ORDER, [registration_id])
    await reshare_order(t, order_row["orderId"] if order_row else None)
    await on_entry_closing(t, registration_id)
    await promote_event_waitlist(t, event)
    summary = f"Cancelled. Everyone involved was told. Late fee {format_money(total_fee)}. {format_money(sim['comesOff'])} came off your bill."
    if claim:
        comes = claim["backCents"] + claim["overCents"] + back_new
        summary += f" If {first_name(event['creatorName'])} got the {format_money(claim['amountCents'])}, {format_money(comes)} comes back."
    await notify_hosts(
        t,
        event,
        "event.signup_cancelled",
        f"{reg['playerName']} cancelled {event['title']}",
        f"It was late, so {first_name(reg['playerName'])} pays {format_money(total_fee)}.{f' ({note})' if note else ''}",
        dedupe=f"event.signup_cancelled:{registration_id}",
    )
    await notify_booker(
        t,
        reg,
        "event.signup_cancelled",
        f"{event['title']}: sign-up cancelled",
        summary,
        f"event.signup_cancelled:{registration_id}:family",
    )
    return {
        "reg": await get_registration(t, registration_id),
        "summary": summary,
        "refundedCents": 0,
        "effects": effects,
        "feeLines": sim["lines"],
        "feeCents": total_fee,
        "outsideBackCents": 0,
        "claimBackCents": back_new,
    }


def fee_close_eligible(event: EventRow, reg: RegistrationRow) -> bool:
    if reg["paidCents"] + reg["paidExternalCents"] != 0:
        return False
    owing_confirmed = reg["status"] == "confirmed" and reg["paymentStatus"] in ("due", "failed")
    if event["kind"] != "camp":
        return owing_confirmed
    held_unpaid = reg["status"] in ("held", "offered") and reg["paymentStatus"] in ("due", "failed")
    return held_unpaid or owing_confirmed


async def try_fee_close(t: Db, event: EventRow, reg: RegistrationRow, registration_id: str, note: str | None) -> RegistrationCancelOutcome | None:
    if not fee_close_eligible(event, reg):
        return None
    sim = await whole_fee_for(t, event, reg)
    if (reg.get("keptFeeCents") or 0) + sim["totalFee"] <= 0:
        return None
    return await close_with_fee(t, event, reg, registration_id, sim, note)


def intime_summary(event: EventRow, basis: int, claim_amount: int | None) -> str:
    summary = f"Cancelled. Everyone involved was told. {format_money(basis)} came off your bill."
    if claim_amount:
        summary += f" If {first_name(event['creatorName'])} got the {format_money(claim_amount)}, it comes back."
    return summary


async def cancelled_words(t: Db, event: EventRow, reg: RegistrationRow, terms: CancelTermsFull, refunded: RefundMade) -> str:
    if event["kind"] == "camp" and reg["status"] in ("held", "offered") and reg["paidCents"] + reg["paidExternalCents"] == 0:
        claim = sent_claim_of(reg)
        return intime_summary(event, bill_basis(reg), claim["amountCents"] if claim else None)
    fee_back = refunded["backCents"] - refunded["cents"]
    if fee_back <= 0 or refunded["cents"] >= reg["paidCents"]:
        return terms["summary"]
    left = await spot_fees_svc.whole_fee_left(t, reg["id"]) or 0
    late = reg["paidCents"] - (reg.get("keptFeeCents") or 0) > refunded["cents"]
    return card_back_words(event, reg, terms, refunded["backCents"], left, late=late)
