from __future__ import annotations

from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core.numbers import round_half_up
from app.domains.events.repo import sent as sent_repo
from app.domains.events.service import capacity as capacity_svc
from app.domains.events.service import waitlist as waitlist_svc
from app.domains.events.service.cancel_quote import free_terms_for
from app.domains.events.service.events import get_event_row
from app.domains.events.service.quote_snapshots import signup_cancel_snapshot, snapshot_version
from app.domains.events.service.refunds import refund_first_starts_at, refund_settings_for
from app.domains.events.service.registration_records import end_lost_hold, get_registration, held_invite_started, hold_lapsed
from app.domains.events.service.views import list_days
from app.domains.payments.service.quote_core import MoneyQuoteInputs, checkout_group

if TYPE_CHECKING:
    from app.core.db import Db
    from app.domains.events.types import EventRow, RegistrationRow
    from app.domains.payments.types import Payment

OPEN_REG_STATUSES = ("held", "offered", "confirmed", "late_cancelled")


async def _regs(t: Db, group: list[Payment], order_id: str | None) -> list[RegistrationRow]:
    seen: dict[str, RegistrationRow] = {}
    for payment in group:
        reg_id = payment.get("registrationId")
        if reg_id:
            reg = await get_registration(t, reg_id)
            if reg is not None:
                seen[reg_id] = reg
    if order_id:
        for row in await t.query(sent_repo.ORDER_REG_IDS, [order_id]):
            if row["id"] not in seen:
                reg = await get_registration(t, row["id"])
                if reg is not None:
                    seen[row["id"]] = reg
    return sorted(seen.values(), key=lambda r: r["id"])


def _quotable_snapshot(snapshot: dict[str, Any]) -> dict[str, Any]:
    event = {key: value for key, value in snapshot["event"].items() if key != "pricing"}
    return {**snapshot, "event": event}


async def build_checkout_quote_inputs(t: Db, lead_payment_id: str) -> MoneyQuoteInputs | None:
    found = await checkout_group(t, lead_payment_id)
    if found is None:
        return None
    group, order_id = found
    regs = await _regs(t, group, order_id)
    if not any(r["status"] in OPEN_REG_STATUSES or r["status"] == "expired" for r in regs):
        return None
    now = clock.ms(clock.business_now())
    events: dict[str, EventRow] = {}
    days_by_event: dict[str, list[dict[str, Any]]] = {}
    terms: list[str] = []
    members: list[dict[str, Any]] = []
    deadlines: list[int] = []
    refund_total = 0
    for reg in regs:
        if reg["eventId"] not in events:
            event = await get_event_row(t, reg["eventId"])
            assert event is not None
            events[reg["eventId"]] = event
            days_by_event[reg["eventId"]] = [
                {"id": d["id"], "date": d["date"], "startsAt": clock.iso(d["startsAt"]), "status": d["status"]} for d in await list_days(t, event["id"])
            ]
        event = events[reg["eventId"]]
        full_days, late_pct = refund_settings_for(event, reg)
        first = await refund_first_starts_at(t, event, reg)
        free_until, _, _ = await free_terms_for(t, event, reg)
        base = reg["balanceDueCents"] if reg["status"] == "confirmed" and reg["balanceDueCents"] is not None else reg["priceCents"]
        if first is None or clock.ms(first) <= now:
            back = 0
        elif (clock.ms(first) - now) / 86400000 >= full_days or late_pct >= 100:
            back = base
        else:
            back = round_half_up(base * late_pct / 100)
        refund_total += back
        if free_until:
            deadlines.append(clock.ms(free_until))
        free_iso = free_until.isoformat() if free_until else ""
        snap = snapshot_version(_quotable_snapshot(await signup_cancel_snapshot(t, event, [reg])))
        covered = set(reg["dayIds"])
        claimable = reg["status"] in ("held", "offered")
        let_go = reg["status"] == "expired"
        room = await capacity_svc.room_for_reg(t, reg) if (claimable or let_go) else True
        held = (not hold_lapsed(reg) and not await held_invite_started(t, reg)) if claimable else (not let_go)
        ends = [e for e in (reg.get("holdExpiresAt"), reg.get("offerExpiresAt")) if e is not None] if reg["status"] == "held" else []
        expiry = min(ends) if ends else (reg.get("offerExpiresAt") if claimable else None)
        terms.append(
            f"{reg['id']}:{reg['status']}:{reg['paymentStatus']}:{base}:{reg['priceCents']}:"
            f"{full_days}:{late_pct}:{free_iso}:{back}:{','.join(reg['dayIds'])}:{snap}:"
            f"{reg['optionId']}:{1 if room else 0}:{1 if held else 0}"
        )
        members.append(
            {
                "id": reg["id"],
                "player": reg["playerName"],
                "price": reg["priceCents"],
                "base": base,
                "back": back,
                "freeUntil": free_iso or None,
                "fullDays": full_days,
                "latePct": late_pct,
                "dayIds": list(reg["dayIds"]),
                "days": [d for d in days_by_event[reg["eventId"]] if d["id"] in covered],
                "optionId": reg["optionId"],
                "room": room,
                "held": held,
                "heldUntil": clock.iso(expiry) if expiry else None,
            }
        )
    return {
        "totalCents": sum(p["amountCents"] + p["processingFeeCents"] for p in group),
        "refundCents": refund_total,
        "terms": ";".join(terms),
        "deadlineMs": min(deadlines) if deadlines else None,
        "detail": {"kind": "registration", "members": members},
    }


async def current_quote_for(t: Db, lead_payment_id: str) -> MoneyQuoteInputs | None:
    return await build_checkout_quote_inputs(t, lead_payment_id)


async def move_roomless_out(t: Db, live: MoneyQuoteInputs) -> str | None:
    detail = live.get("detail") or {}
    if detail.get("kind") != "registration":
        return None
    spot_taken = False
    expired_events: set[str] = set()
    for member in detail.get("members") or []:
        reg = await get_registration(t, member["id"])
        if reg is None or reg["status"] not in ("held", "offered"):
            continue
        if hold_lapsed(reg) or await held_invite_started(t, reg):
            member["stopped"] = await end_lost_hold(t, reg)
            expired_events.add(reg["eventId"])
            continue
        if await capacity_svc.room_for_reg(t, reg):
            continue
        member["stopped"] = await end_lost_hold(t, reg)
        spot_taken = True
    for event_id in expired_events:
        event = await get_event_row(t, event_id)
        if event is not None:
            await waitlist_svc.promote_event_waitlist(t, event)
    if spot_taken:
        return "spot_taken"
    return "hold_expired" if expired_events else None
