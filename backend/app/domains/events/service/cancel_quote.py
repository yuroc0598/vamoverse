from __future__ import annotations

from datetime import timedelta
from typing import TYPE_CHECKING, Literal

from app.core import clock
from app.core.clock import Instant
from app.core.db import Db
from app.domains.events.repo import withdrawals as wd_repo
from app.domains.events.service import spot_fees as spot_fees_svc
from app.domains.events.service import whole_fee as whole_fee_svc
from app.domains.events.service.day_moved import day_move_info
from app.domains.events.service.money_back import back_lines_for, card_back_words
from app.domains.events.service.order_bill import open_bill
from app.domains.events.service.quote_snapshots import day_cancel_snapshot, signup_cancel_snapshot, snapshot_version
from app.domains.events.service.refunds import (
    cancel_terms_for,
    refund_first_starts_at,
    refund_settings_for,
    registration_owed,
)
from app.domains.events.service.registration_records import get_registration
from app.domains.events.service.views import list_days
from app.domains.events.service.withdrawals import cancel_registration, cancel_signup_day
from app.domains.payments.service.direct import sent_claim_of
from app.domains.payments.service.orders import BackLineInput, money_back_for_spots, with_sums
from app.shared.format import format_money

if TYPE_CHECKING:
    from app.domains.events.types import (
        CancelMoney,
        CancelTermsFull,
        EventDayView,
        EventRow,
        RegistrationCancelOutcome,
        RegistrationRow,
        SignupCancelPlayer,
        SignupCancelQuote,
        SignupDayCancelOutcome,
    )

FreeBecause = Literal["rule", "no_fee", "coach_moved"]


async def free_terms_for(t: Db, event: EventRow, reg: RegistrationRow) -> tuple[Instant | None, FreeBecause | None, bool]:
    first = await refund_first_starts_at(t, event, reg)
    if first is None:
        return None, None, True
    full_days, late_pct = refund_settings_for(event, reg)
    if late_pct >= 100:
        return first, "no_fee", clock.ms(first) <= clock.ms(clock.business_now())
    free_until = first - timedelta(days=full_days)
    if clock.ms(clock.business_now()) <= clock.ms(free_until):
        return free_until, "rule", False
    return free_until, None, clock.ms(first) <= clock.ms(clock.business_now())


async def day_money_for_outcome(
    t: Db, event: EventRow, before: RegistrationRow, outcome: SignupDayCancelOutcome, after: RegistrationRow | None, started: bool
) -> tuple[CancelMoney, list[BackLineInput]]:
    live = after if after is not None else await get_registration(t, before["id"])
    assert live is not None
    fee_back = max(0, before["feeLeftCents"] - live["feeLeftCents"])
    price_part = max(0, outcome["refundedCents"] - fee_back)
    paid_total = before["paidCents"] + before["inHandCents"]
    late_fee = outcome["feeKeptCents"]
    fee_part = max(0, outcome["refundedCents"] - price_part)
    day_fee = await spot_fees_svc.stored_day_fee(t, before["id"], outcome["dayId"]) or 0
    day_fee_kept = max(0, day_fee - fee_back)
    paid_day = min(price_part + outcome["outsideBackCents"] + late_fee, paid_total) + fee_part + day_fee_kept
    held_drop = max(0, before["priceCents"] - outcome["priceAfterCents"] - price_part) if before["status"] in ("held", "offered") else 0
    claim = sent_claim_of(before)
    lines = back_lines_for(
        price_part=price_part,
        fee_part=fee_part,
        outside_back=outcome["outsideBackCents"],
        pay_method=before["payMethod"],
        claim_back=outcome["claimBackCents"],
        claim_method=claim["method"] if claim else None,
        bill_drop=0 if claim else max(0, registration_owed(before) - registration_owed(live)),
        held_drop=held_drop,
    )
    free_until, free_because, first_started = await free_terms_for(t, event, before)
    full_days, late_pct = refund_settings_for(event, before)
    money: CancelMoney = {
        "freeUntil": free_until,
        "freeBecause": free_because,
        "windowHours": full_days * 24,
        "feePercent": max(0, 100 - late_pct),
        "started": started or first_started,
        "paidCents": paid_day,
        "owedCents": outcome["shareCents"],
        "lateFeeCents": late_fee,
        "cardFeeKeptCents": day_fee_kept,
        "prepaidUsed": False,
        "chargeAt": None,
        "remainingBillCents": None,
        "back": money_back_for_spots(lines),
    }
    if claim:
        money["reportedCents"] = claim["amountCents"]
    return with_sums(money, money.get("chargedCents", money["paidCents"])), lines


async def signup_money_for_outcome(
    t: Db, event: EventRow, before: RegistrationRow, outcome: RegistrationCancelOutcome, fee_now: int
) -> tuple[CancelMoney, list[BackLineInput]]:
    live = outcome["reg"]
    assert live is not None
    price_part = max(0, outcome["refundedCents"] - max(0, before["feeLeftCents"] - live["feeLeftCents"]))
    fee_part = max(0, outcome["refundedCents"] - price_part)
    claim = sent_claim_of(before)
    lines = back_lines_for(
        price_part=price_part,
        fee_part=fee_part,
        outside_back=outcome["outsideBackCents"],
        pay_method=before["payMethod"],
        claim_back=outcome["claimBackCents"],
        claim_method=claim["method"] if claim else None,
        bill_drop=0 if claim else max(0, registration_owed(before) - registration_owed(live)),
        held_drop=0,
    )
    free_until, free_because, first_started = await free_terms_for(t, event, before)
    full_days, late_pct = refund_settings_for(event, before)
    kept = before.get("keptFeeCents") or 0
    paid = max(0, before["paidCents"] + before["inHandCents"] - kept)
    money: CancelMoney = {
        "freeUntil": free_until,
        "freeBecause": free_because,
        "windowHours": full_days * 24,
        "feePercent": max(0, 100 - late_pct),
        "started": first_started,
        "paidCents": paid,
        "owedCents": max(0, whole_fee_svc.bill_basis(before) - kept),
        "lateFeeCents": max(0, outcome["feeCents"] - kept, paid - price_part - outcome["outsideBackCents"]),
        "cardFeeKeptCents": max(0, fee_now - fee_part),
        "prepaidUsed": False,
        "chargeAt": None,
        "remainingBillCents": None,
        "back": money_back_for_spots(lines),
    }
    if paid and fee_now:
        money["chargedCents"] = paid + fee_now
    if claim:
        money["reportedCents"] = claim["amountCents"]
    return with_sums(money, money.get("chargedCents", money["paidCents"])), lines


def combine_money(rows: list[CancelMoney], lines: list[BackLineInput]) -> CancelMoney:
    inns = [line for line in lines if line["way"] != "nothing"]
    becauses: set[FreeBecause | None] = {row["freeBecause"] for row in rows}
    untils = sorted(row["freeUntil"] for row in rows if row["freeUntil"] is not None)
    because: FreeBecause | None = None if None in becauses or len(becauses) > 1 else next(iter(becauses))
    reported = sum(row.get("reportedCents") or 0 for row in rows)
    money: CancelMoney = {
        "freeUntil": untils[0] if untils else None,
        "freeBecause": because,
        "windowHours": rows[0]["windowHours"],
        "feePercent": max(row["feePercent"] for row in rows),
        "started": rows[0]["started"],
        "paidCents": sum(row["paidCents"] for row in rows),
        "owedCents": sum(row["owedCents"] for row in rows),
        "lateFeeCents": sum(row["lateFeeCents"] for row in rows),
        "cardFeeKeptCents": sum(row["cardFeeKeptCents"] for row in rows),
        "prepaidUsed": any(row["prepaidUsed"] for row in rows),
        "chargeAt": None,
        "remainingBillCents": None,
        "back": money_back_for_spots(inns),
    }
    if any("chargedCents" in row for row in rows):
        money["chargedCents"] = sum(row.get("chargedCents", row["paidCents"]) for row in rows)
    if reported:
        money["reportedCents"] = reported
    return with_sums(money, sum(row.get("receivedCents", 0) for row in rows))


async def finish_quote(t: Db, version: str, bill: dict[str, int], players: list[SignupCancelPlayer], lines: list[BackLineInput]) -> SignupCancelQuote:
    left = await open_bill(t, [p["registrationId"] for p in players])
    ordered = sorted(players, key=lambda p: (p["name"], p["playerId"]))
    together = combine_money([p["money"] for p in ordered], lines) if len(ordered) > 1 else None
    for player in ordered:
        mine = player["registrationId"]
        player["money"]["remainingBillCents"] = sum(bill.values()) - bill.get(mine, 0) + left.get(mine, 0) or None
    if together:
        together["remainingBillCents"] = sum(left.values()) or None
    return {"version": version, "players": ordered, "together": together}


async def named_terms(db: Db, event: EventRow, reg: RegistrationRow, quote: SignupCancelQuote | None) -> CancelTermsFull | None:
    registration_id = reg["id"]
    late_fee = await whole_fee_svc.late_fee_for(db, event, reg)
    terms = cancel_terms_for(reg, event, await refund_first_starts_at(db, event, reg), late_fee=late_fee)
    mine = next((p["money"] for p in quote["players"] if p["registrationId"] == registration_id), None) if quote else None
    if terms is None or mine is None:
        return terms
    fee_back = sum(line["cardFeeCents"] for line in mine["back"]["lines"])
    if fee_back and mine["freeBecause"] is None:
        return {
            **terms,
            "summary": card_back_words(event, reg, terms, terms["refundCents"] + fee_back, mine["cardFeeKeptCents"], late=mine["lateFeeCents"] > 0),
        }
    if mine["lateFeeCents"] <= 0 or mine["paidCents"] > 0:
        return terms
    off = sum(line["priceCents"] for line in mine["back"]["lines"] if line["way"] == "off_bill")
    said = terms["summary"].replace("Cancel for free.", "").strip()
    parts = [f"Late fee {format_money(mine['lateFeeCents'])}.", f"{format_money(off)} comes off your bill." if off else "", said]
    return {**terms, "summary": " ".join(part for part in parts if part), "rule": f"Cancelling now keeps {format_money(mine['lateFeeCents'])}."}


async def build_day_cancel_quote(t: Db, event: EventRow, regs: list[RegistrationRow], day_id: str, own_player_id: str | None) -> SignupCancelQuote:
    snapshot = await day_cancel_snapshot(t, event, regs, day_id)
    bill = await open_bill(t, [reg["id"] for reg in regs])
    day_started = any(d["id"] == day_id and d["startsAt"] <= clock.iso(clock.business_now()) for d in snapshot["days"])
    players: list[SignupCancelPlayer] = []
    lines: list[BackLineInput] = []
    for reg in regs:
        outcome = await cancel_signup_day(t, reg["id"], day_id)
        player, spot = await player_for_day_outcome(t, event, reg, outcome, day_started, own_player_id)
        lines.extend(spot)
        players.append(player)
    return await finish_quote(t, snapshot_version(snapshot), bill, players, lines)


async def player_for_day_outcome(
    t: Db, event: EventRow, reg: RegistrationRow, outcome: SignupDayCancelOutcome, day_started: bool, own_player_id: str | None
) -> tuple[SignupCancelPlayer, list[BackLineInput]]:
    money, lines = await day_money_for_outcome(t, event, reg, outcome, await get_registration(t, reg["id"]), day_started)
    moved = await day_move_info(t, outcome["dayId"], reg["id"])
    [day_row] = await t.query(wd_repo.DAY_START, [outcome["dayId"]])
    if moved["movedByCoach"] and not day_started:
        money["freeBecause"] = "coach_moved"
        money["freeUntil"] = day_row["startsAt"]
    line_until = day_row["startsAt"] if moved["movedByCoach"] else money["freeUntil"]
    days = await _own_days(t, [d for d in await list_days(t, event["id"]) if d["id"] == outcome["dayId"]], {**reg, "dayIds": [outcome["dayId"]]})
    player: SignupCancelPlayer = {
        "playerId": reg["playerId"] or "",
        "name": reg["playerName"],
        "registrationId": reg["id"],
        "money": money,
        "feeLines": [
            {
                "dayId": outcome["dayId"],
                "day": outcome["dayLabel"],
                "shareCents": outcome["shareCents"],
                "feeCents": outcome["feeKeptCents"],
                "cardFeeCents": await spot_fees_svc.stored_day_fee(t, reg["id"], outcome["dayId"]),
                "freeUntil": line_until,
            }
        ],
        "days": days,
        "isSelf": own_player_id is not None and reg["playerId"] == own_player_id,
    }
    return player, lines


async def _own_days(t: Db, event_days: list[EventDayView], reg: RegistrationRow) -> list[EventDayView]:
    out: list[EventDayView] = []
    for day in event_days:
        if day["id"] not in reg["dayIds"]:
            continue
        moved = day["movedByCoach"] and bool((await day_move_info(t, day["id"], reg["id"]))["movedByCoach"])
        out.append({**day, "movedByCoach": moved})
    return out


async def build_signup_cancel_quote(t: Db, event: EventRow, regs: list[RegistrationRow], own_player_id: str | None) -> SignupCancelQuote:
    snapshot = await signup_cancel_snapshot(t, event, regs)
    bill = await open_bill(t, [reg["id"] for reg in regs])
    players: list[SignupCancelPlayer] = []
    lines: list[BackLineInput] = []
    event_days = await list_days(t, event["id"])
    for reg in regs:
        days = await _own_days(t, event_days, reg)
        fee_now = await spot_fees_svc.whole_fee_left(t, reg["id"])
        outcome = await cancel_registration(t, reg["id"])
        money, spot = await signup_money_for_outcome(t, event, reg, outcome, reg["feeLeftCents"] if fee_now is None else fee_now)
        lines.extend(spot)
        players.append(
            {
                "playerId": reg["playerId"] or "",
                "name": reg["playerName"],
                "registrationId": reg["id"],
                "money": money,
                "feeLines": outcome["feeLines"],
                "days": days,
                "isSelf": own_player_id is not None and reg["playerId"] == own_player_id,
            }
        )
    return await finish_quote(t, snapshot_version(snapshot), bill, players, lines)
