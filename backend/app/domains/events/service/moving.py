from __future__ import annotations

from typing import TYPE_CHECKING, Literal, NoReturn

from app.core import clock, text
from app.core import json as codec
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.core.ids import new_id
from app.domains.events.repo import moving as repo
from app.domains.events.service.events import event_span
from app.domains.events.service.pairing import new_partner_code
from app.domains.events.service.refunds import close_with_refund, refund_options_for
from app.domains.events.service.registration_records import lock_registration, no_effects, notify_booker, option_label, payer_name
from app.domains.events.service.views import eligibility_for, limits_for, list_options
from app.domains.events.service.waitlist import admit_size, freed_spot_text, promote_event_waitlist
from app.domains.events.types import RegistrationClosing
from app.domains.payments.service.direct import sent_claim_of
from app.shared.events_format import option_seats_text
from app.shared.format import format_money, move_full_text, moved_pay_text
from app.shared.names import first_name
from app.shared.wording import ADMIT_COPY, PAY_METHOD_LABELS

if TYPE_CHECKING:
    from app.domains.events.types import (
        EventOptionView,
        EventRow,
        MoveContext,
        MovedRegistration,
        MovedTo,
        MoveTarget,
        MoveWrite,
        PriorSwitch,
        RegistrationRow,
    )
    from app.domains.settlement.types import Effects
    from app.shared.format_groups import MoveFull

RefundArg = Literal["none", "policy", "full"]

MOVE_MESSAGES = {
    "organizer_only": "Switching cancels the current spot and its refund, so only {name} can do it.",
    "full": "Full.",
    "ineligible": "Not eligible for this one.",
    "same_option": "Already in this one.",
    "started": "It has already started.",
    "draw_made": "The draw is made, so divisions are set.",
}


def not_confirmed() -> NoReturn:
    raise fail.conflict("Only a confirmed sign-up can switch. Cancel it and sign up again instead.", {"reason": "not_confirmed"})


async def move_targets(t: Db, event: EventRow, reg: RegistrationRow, can_refund: bool) -> list[MoveTarget]:
    if reg["status"] != "confirmed":
        not_confirmed()
    span = await event_span(t, event["id"])
    started = span is None or clock.ms(span["firstStartsAt"]) <= clock.ms(clock.business_now())
    player = await maybe_one(t, repo.MOVE_PLAYER, [reg["playerId"]]) if reg["playerId"] else None
    age_date = (span["startDate"][:4] + "-12-31") if event["kind"] == "match" and span else (span["startDate"] if span else None)
    options = await list_options(t, event, None, set(reg["dayIds"]))
    shown = {o["id"]: o["seatsLeft"] for o in await list_options(t, event)}
    from_option = next((o for o in options if o["id"] == reg["optionId"]), None)
    refund_options = None if started or not can_refund else refund_options_for(reg, event, span["firstStartsAt"] if span else None)
    claim = sent_claim_of(reg)
    payer = await payer_name(t, reg)
    paid_something = bool(claim) or reg["paymentStatus"] in ("paid", "paid_external", "partially_refunded")
    said = f"{payer} says they sent {format_money(claim['amountCents'])} by {PAY_METHOD_LABELS[claim['method']]}. " if claim else ""
    ctx: MoveContext = {
        "event": event,
        "reg": reg,
        "started": started,
        "player": player,
        "age_date": age_date,
        "from_option": from_option,
        "refund_options": refund_options,
        "claim": claim,
        "payer": payer,
        "paid_something": paid_something,
        "said": said,
        "freed": set(reg["dayIds"]),
        "group_count": len(options),
        "shown": shown,
        "can_refund": can_refund,
    }
    return [await _move_target(t, ctx, o) for o in options]


async def _move_target(t: Db, ctx: MoveContext, o: EventOptionView) -> MoveTarget:
    event, reg = ctx["event"], ctx["reg"]
    name = first_name(reg["playerName"])
    seats_left = o["seatsLeft"]
    fits = (
        eligibility_for(
            {**limits_for(event, o), "drawMade": False},
            ctx["player"],
            options={"age_on_date": ctx["age_date"], "seats_left": max(1, seats_left), "is_open": True, "already_registered": False},
        )
        if ctx["player"]
        else None
    )
    from_option = ctx["from_option"]
    draw_made = bool(
        (o.get("division") and (o.get("division") or {}).get("drawStatus") != "none")
        or (from_option and from_option.get("division") and (from_option.get("division") or {}).get("drawStatus") != "none")
    )
    reason: Literal["full", "started", "draw_made", "organizer_only", "ineligible", "same_option"] | None = (
        "same_option"
        if o["id"] == reg["optionId"]
        else "started"
        if ctx["started"]
        else "draw_made"
        if draw_made
        else "organizer_only"
        if not ctx["can_refund"]
        else ("ineligible" if fits and not fits["eligible"] else None)
    )
    full = reason is None and seats_left <= 0
    full_text = ""
    if full:
        size = await admit_size(t, event, o["id"], ctx["freed"], ctx["group_count"] > 1)
        daily = size["event"] is not None and ctx["group_count"] > 1
        waiting = [r["name"] for r in await t.query(repo.MOVE_WAITING_NAMES, [o["id"]])]
        if daily:
            assert size["event"] is not None
            count = size["event"]
        else:
            count = size["size"]
        full_arg: MoveFull = {
            "group": o["label"],
            "capacity": size["limit"],
            "taken": size["taken"],
            "name": name,
            "count": count,
            "kids": event["audience"] == "juniors",
            "daily": daily,
            "waiting": waiting,
        }
        full_text = f"{move_full_text(full_arg)} "
    price = o["currentPriceCents"]
    owe = f"Then {ctx['payer']} pays {format_money(price)} for {o['label']}." if price > 0 else f"{o['label']} is free."
    nothing_back = (
        f" {ADMIT_COPY['noMoneyBack']}"
        if ctx["paid_something"]
        else f" {text.fill(ADMIT_COPY['nothingPaidFor'], group=from_option['label'] if from_option else '')}"
    )
    from_label = from_option["label"] if from_option else ""
    freed_line = await freed_spot_text(t, event, reg, o["dayIds"]) if reason is None else None
    tail = f" {freed_line}" if freed_line else ""
    noback = "" if ctx["refund_options"] else nothing_back
    confirm = f"{full_text}{ctx['said']}{name}’s {from_label} spot is cancelled.{noback} {owe}{tail}"
    shown = ctx["shown"]
    return {
        "optionId": o["id"],
        "label": o["label"],
        "dayIds": o["dayIds"],
        "priceCents": price,
        "seatsLeft": shown.get(o["id"], seats_left),
        "seatsText": option_seats_text(shown.get(o["id"], seats_left), o["waitlistCount"]),
        "allowed": reason is None,
        "reason": reason,
        "message": text.fill(MOVE_MESSAGES[reason], name=event["creatorName"] or "the organizer") if reason else None,
        "refundChoice": bool(ctx["refund_options"]),
        "refundOptions": ctx["refund_options"],
        "confirm": confirm,
        "full": full,
    }


async def prior_switch(t: Db, registration_id: str, to_option_id: str) -> PriorSwitch | None:
    row = await maybe_one(t, repo.PRIOR_SWITCH, [registration_id])
    if not row or row["after"]["optionId"] != to_option_id:
        return None
    return {"registrationId": row["after"]["registrationId"], "refundedCents": row["after"]["refundedCents"], "summary": row["after"]["summary"]}


async def moved_to(db: Db, registration_id: str) -> MovedTo | None:
    row = await maybe_one(db, repo.MOVED_TO, [registration_id])
    return {"registrationId": row["registrationId"], "optionLabel": row["optionLabel"]} if row else None


async def move_registration(t: Db, registration_id: str, to_option_id: str, can_refund: bool, by_user_id: str, refund: RefundArg | None) -> MovedRegistration:
    locked = await lock_registration(t, registration_id)
    event, reg = locked["event"], locked["reg"]
    if reg["status"] == "cancelled":
        done = await prior_switch(t, registration_id, to_option_id)
        if done:
            return {**done, "effects": no_effects()}
    if reg["status"] != "confirmed":
        not_confirmed()
    targets = await move_targets(t, event, reg, can_refund)
    target = next((m for m in targets if m["optionId"] == to_option_id), None)
    if target is None:
        raise fail.not_found("Option")
    if not target["allowed"]:
        raise fail.forbidden(target["message"] or "Not possible.", {"reason": target["reason"] or "not_allowed"})
    twin = reg["playerId"] and await maybe_one(t, repo.MOVE_TWIN, [to_option_id, reg["playerId"], registration_id])
    if twin:
        raise fail.conflict(f"{reg['playerName']} is already signed up for {target['label']}.", {"reason": "already_registered"})
    if target["refundChoice"] and not refund:
        raise fail.bad_request("Choose the refund for the current spot.", {"reason": "refund_required"})
    effects: Effects = no_effects()
    closing = RegistrationClosing(event, reg, by_user_id)
    info, next_id = await _move_write(t, closing, registration_id, target, to_option_id, refund, effects)
    return await _move_announce(t, event, reg, registration_id, target, info, next_id, effects)


async def _move_write(
    t: Db, closing: RegistrationClosing, registration_id: str, target: MoveTarget, to_option_id: str, refund: RefundArg | None, effects: Effects
) -> tuple[MoveWrite, str]:
    event, reg, by_user_id = closing.event, closing.reg, closing.by_user_id
    from_label = await option_label(t, reg["optionId"])
    closed = await close_with_refund(
        t,
        closing,
        refund if target["refundChoice"] and refund else "none",
        f"{reg['playerName']} switched to {target['label']}.",
        f"{registration_id}:moved",
        effects,
        f"Switched to {target['label']}",
    )
    next_id = new_id("reg")
    price = target["priceCents"]
    kept_method = price > 0 and reg["payMethod"] and reg["payMethod"] != "card" and reg["payMethod"] in event["methods"]
    await t.query(
        repo.MOVE_INSERT,
        [
            registration_id,
            next_id,
            to_option_id,
            price,
            "due" if price > 0 else "none",
            new_partner_code(),
            reg["payMethod"] if kept_method else None,
        ],
    )
    payer = await payer_name(t, reg)
    summary_parts = [
        text.fill(ADMIT_COPY["moved"], name=first_name(reg["playerName"]), group=target["label"]),
        f"{format_money(closed['refundedCents'])} refunded to their card." if closed["refundedCents"] else "",
        f"Send {payer} {format_money(closed['directBackCents'])} back." if closed["directBackCents"] else "",
        text.fill(text.fill(ADMIT_COPY["movedToldPay"], amount=format_money(price)) if price > 0 else ADMIT_COPY["movedTold"], payer=payer),
    ]
    summary = " ".join(p for p in summary_parts if p)
    await t.query(
        repo.MOVE_CHANGE_INSERT,
        [
            new_id("erc"),
            registration_id,
            by_user_id,
            codec.text({"optionId": reg["optionId"], "priceCents": reg["priceCents"]}),
            codec.text(
                {"optionId": to_option_id, "priceCents": price, "registrationId": next_id, "refundedCents": closed["refundedCents"], "summary": summary}
            ),
        ],
    )
    info: MoveWrite = {"closed": closed, "summary": summary, "price": price, "kept_method": kept_method, "from_label": from_label}
    return info, next_id


async def _move_announce(
    t: Db,
    event: EventRow,
    reg: RegistrationRow,
    registration_id: str,
    target: MoveTarget,
    info: MoveWrite,
    next_id: str,
    effects: Effects,
) -> MovedRegistration:
    closed, summary, price, kept_method = info["closed"], info["summary"], info["price"], info["kept_method"]
    from_label = info["from_label"]
    card_msg = f" {format_money(closed['refundedCents'])} is on its way back to you." if closed["refundedCents"] else ""
    pay_msg = f" {moved_pay_text(price, target['label'], reg['payMethod'] if kept_method else None)}" if price > 0 else ""
    money = f"{card_msg}{closed['askBack']}{pay_msg}"
    await notify_booker(
        t,
        {"id": next_id, "bookedByUserId": reg["bookedByUserId"], "playerName": reg["playerName"], "photoConsent": reg["photoConsent"]},
        "event.moved",
        text.fill(
            ADMIT_COPY["movedNotice"], coach=first_name(event["creatorName"]), kid=first_name(reg["playerName"]), to=target["label"], **{"from": from_label}
        ),
        f"{event['title']}.{money}",
        f"event.moved:{registration_id}",
    )
    waiting_before = {r["id"] for r in await t.query(repo.MOVE_WAITING_BEFORE, [reg["optionId"]])}
    await promote_event_waitlist(t, event)
    got = await t.query(repo.MOVE_GOT, [list(waiting_before)]) if waiting_before else []
    full_summary = f"{summary} {' '.join(text.fill(ADMIT_COPY['movedFreed'], name=g['name'], group=from_label) for g in got)}" if got else summary
    return {"registrationId": next_id, "refundedCents": closed["refundedCents"], "summary": full_summary, "effects": effects}
