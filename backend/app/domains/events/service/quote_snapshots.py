from __future__ import annotations

from datetime import timedelta
from hashlib import sha256
from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core import json as codec
from app.core.db import Db
from app.core.numbers import round_half_up
from app.domains.events.repo import parts as parts_repo
from app.domains.events.service import whole_fee as whole_fee_svc
from app.domains.events.service.refunds import cancel_terms_for, day_share_cents, refund_first_starts_at, refund_pct_for, refund_settings_for
from app.domains.events.service.views import list_days
from app.domains.payments.service.direct import sent_claim_of

if TYPE_CHECKING:
    from app.domains.events.types import EventOptionView, EventRow, RegistrationRow


def snapshot_version(snapshot: dict[str, Any]) -> str:
    return sha256(codec.text(snapshot).encode()).hexdigest()


async def _refund_phase(t: Db, event: EventRow, reg: RegistrationRow) -> str:
    first = await refund_first_starts_at(t, event, reg)
    now = clock.ms(clock.business_now())
    if first is None or clock.ms(first) <= now:
        return "started"
    full_days, _ = refund_settings_for(event, reg)
    return "free" if now < clock.ms(first - timedelta(days=full_days)) else "late"


async def _day_back_fee(t: Db, event: EventRow, reg: RegistrationRow, day_id: str) -> tuple[int, int]:
    days = [d for d in await list_days(t, event["id"]) if d["id"] in reg["dayIds"] and d["status"] == "scheduled"]
    day = next((d for d in await list_days(t, event["id"]) if d["id"] == day_id), None)
    share = await day_share_cents(t, reg, max(1, len(days)))
    if day is None or day["status"] != "scheduled" or clock.ms(day["startsAt"]) <= clock.ms(clock.business_now()):
        return 0, share
    pct = refund_pct_for(event, await refund_first_starts_at(t, event, reg), reg=reg)
    back = round_half_up(share * pct / 100)
    return back, share - back


async def _signup_back_remains(t: Db, event: EventRow, reg: RegistrationRow) -> tuple[int, int, list[int]]:
    if (event["kind"] == "camp" and reg["paidCents"] + reg["paidExternalCents"] == 0) or whole_fee_svc.fee_close_eligible(event, reg):
        sim = await whole_fee_svc.whole_fee_for(t, event, reg)
        kept_old = sum(row["kept"] for row in await t.query(parts_repo.KEPT_FOR_REG, [reg["id"]]))
        return sim["comesOff"], kept_old + sim["totalFee"], [line["feeCents"] for line in sim["lines"]]
    terms = cancel_terms_for(reg, event, await refund_first_starts_at(t, event, reg), late_fee=await whole_fee_svc.late_fee_for(t, event, reg))
    if terms is None:
        return 0, 0, []
    return terms["refundCents"] + terms["outsideBackCents"] + terms["claimBackCents"], 0, []


async def _reg_snapshot(t: Db, event: EventRow, reg: RegistrationRow, day_id: str | None = None) -> dict[str, Any]:
    claim = sent_claim_of(reg)
    if day_id is not None:
        back, fee = await _day_back_fee(t, event, reg, day_id)
        remains, day_fees = 0, [fee]
    else:
        back, remains, day_fees = await _signup_back_remains(t, event, reg)
        fee = remains
    return {
        "id": reg["id"],
        "phase": await _refund_phase(t, event, reg),
        "status": reg["status"],
        "backCents": back,
        "feeCents": fee,
        "remainsCents": remains,
        "dayFees": day_fees,
        "dayIds": sorted(reg["dayIds"]),
        "priceCents": reg["priceCents"],
        "paidCents": reg["paidCents"],
        "feeLeftCents": reg["feeLeftCents"],
        "paidExternalCents": reg["inHandCents"],
        "sentAt": clock.iso(reg["sentAt"]) if reg["sentAt"] else None,
        "sentCents": reg["sentCents"],
        "sentMethod": reg["sentMethod"],
        "refundFullDaysBefore": reg.get("refundFullDaysBefore"),
        "refundLatePct": reg.get("refundLatePct"),
        "refundFirstDayId": reg.get("refundFirstDayId"),
        "perDayCents": reg.get("perDayCents"),
        "claim": {"method": claim["method"], "cents": claim["amountCents"]} if claim else None,
    }


async def _camp_days_snapshot(t: Db, event_id: str) -> list[dict[str, Any]]:
    return [{"id": d["id"], "startsAt": clock.iso(d["startsAt"]), "status": d["status"]} for d in await list_days(t, event_id)]


async def day_cancel_snapshot(t: Db, event: EventRow, regs: list[RegistrationRow], day_id: str) -> dict[str, Any]:
    return {
        "dayId": day_id,
        "event": {
            "status": event["status"],
            "refund": [event["refundFullDaysBefore"], event["lateRefundPct"]],
            "pricing": [event["pricingMode"], event["pricePerDayCents"]],
        },
        "days": await _camp_days_snapshot(t, event["id"]),
        "regs": [await _reg_snapshot(t, event, reg, day_id) for reg in regs],
    }


async def signup_cancel_snapshot(t: Db, event: EventRow, regs: list[RegistrationRow]) -> dict[str, Any]:
    return {
        "event": {
            "status": event["status"],
            "refund": [event["refundFullDaysBefore"], event["lateRefundPct"]],
            "pricing": [event["pricingMode"], event["pricePerDayCents"]],
        },
        "days": await _camp_days_snapshot(t, event["id"]),
        "regs": [await _reg_snapshot(t, event, reg) for reg in regs],
    }


async def takeoff_snapshot(t: Db, event: EventRow, reg: RegistrationRow, day_ids: list[str]) -> dict[str, Any]:
    return {
        "dayIds": sorted(day_ids),
        "event": {
            "status": event["status"],
            "refund": [event["refundFullDaysBefore"], event["lateRefundPct"]],
            "pricing": [event["pricingMode"], event["pricePerDayCents"]],
        },
        "days": await _camp_days_snapshot(t, event["id"]),
        "regs": [await _reg_snapshot(t, event, reg)],
    }


def snapshot_reason(snapshot: dict[str, Any], day_id: str | None) -> str:
    if snapshot["event"]["status"] == "cancelled" or not [d for d in snapshot["days"] if d["status"] == "scheduled"]:
        return "camp_cancelled"
    if day_id is not None:
        day = next((d for d in snapshot["days"] if d["id"] == day_id), None)
        if day is None or day["status"] != "scheduled":
            return "day_cancelled"
        if day["startsAt"] <= clock.iso(clock.business_now()):
            return "started"
    return "version_changed"


async def decline_snapshot(t: Db, event: EventRow, reg: RegistrationRow) -> dict[str, Any]:
    covered = set(reg["dayIds"])
    days = [d for d in await _camp_days_snapshot(t, event["id"]) if d["id"] in covered]
    return {"registrationId": reg["id"], "status": reg["status"], "priceCents": reg["priceCents"], "days": days}


def decline_snapshot_reason(snapshot: dict[str, Any]) -> str:
    if snapshot["status"] != "invited":
        return "invite_closed"
    if not [d for d in snapshot["days"] if d["status"] == "scheduled"]:
        return "camp_cancelled"
    return "version_changed"


async def signup_snapshot(t: Db, event: EventRow, options: list[EventOptionView]) -> dict[str, Any]:
    return {
        "event": {
            "status": event["status"],
            "refund": [event["refundFullDaysBefore"], event["lateRefundPct"]],
            "methods": sorted(event["methods"]),
            "pricing": [event["pricingMode"], event["pricePerDayCents"]],
        },
        "options": [{"id": o["id"], "label": o["label"], "priceCents": o["currentPriceCents"]} for o in options],
        "days": await _camp_days_snapshot(t, event["id"]),
    }
