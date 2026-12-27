from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Literal

from app.core import clock, text
from app.core.db import Db, maybe_one
from app.core.errors import AppError, fail
from app.core.ids import new_id
from app.domains.accounts.service.first_join import record_registration_first_join
from app.domains.accounts.service.guardians import assert_junior_bookable
from app.domains.accounts.service.players import require_managed_player
from app.domains.events.repo import signing_up as repo
from app.domains.events.service.capacity import room_for_reg
from app.domains.events.service.eligibility import INELIGIBLE_MESSAGES
from app.domains.events.service.events import event_span, require_event_row
from app.domains.events.service.pairing import entry_for_code, new_partner_code, pair_registrations, pair_waiting_partner
from app.domains.events.service.quote import check_order_signup_versions, check_signup_version
from app.domains.events.service.registration_records import (
    HOLD_MS,
    add_event_student,
    announce_confirmed,
    get_registration,
    notify_hosts,
    require_registration,
    tell_signed_up,
)
from app.domains.events.service.signups import claim as claim_svc
from app.domains.events.service.spot_terms import card_only
from app.domains.events.service.views import closed_message, current_waiver, eligibility_for, limits_for, list_days, list_options, signup_state
from app.domains.events.signup_schemas import PartnerInviteCode, PartnerLooking
from app.domains.payments.service.core import create_checkout_payment
from app.domains.payments.service.orders import create_order, fee_shares, find_order
from app.domains.payments.service.payhow import choose_pay_method
from app.shared.names import first_name
from app.shared.wording import ADMIT_COPY, ORDER_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor, Player
    from app.domains.events.signup_schemas import NewRegistration, WaiverConsent
    from app.domains.events.types import ConfirmedReg, EventOptionView, EventRow, EventSpan, EventWaiver, PlacedSignup, PlacedSignupOrder
    from app.domains.payments.types import NewPayment, PayChoice


@dataclass
class SignupOrder:
    id: str
    fee_share_cents: int
    position: int


@dataclass
class CheckedSignup:
    claim_id: str | None
    waitlist: bool
    filled_up: bool
    doubles: bool
    partner: PartnerInviteCode | PartnerLooking | None
    partner_of: str | None
    waiver: EventWaiver | None
    waiver_input: WaiverConsent | None
    price: int
    choice: PayChoice
    status: Literal["held", "confirmed", "waitlisted"]
    payment_status: Literal["due", "none"]


@dataclass
class StoredSignup:
    actor: Actor
    signup: NewRegistration
    event: EventRow
    option: EventOptionView
    player: Player
    checked: CheckedSignup
    order: SignupOrder | None


def _confirmed_reg(reg_id: str, actor_id: str, player_name: str, photo_consent: bool) -> ConfirmedReg:
    return {"id": reg_id, "bookedByUserId": actor_id, "playerName": player_name, "photoConsent": photo_consent}


async def register(t: Db, actor: Actor, event_id: str, signup: NewRegistration, ip: str | None, *, order: SignupOrder | None = None) -> PlacedSignup:
    option_id = signup.option_id or ""
    player_id = signup.player_id or ""
    event = await require_event_row(t, event_id, for_update=True)
    span = await event_span(t, event["id"])
    state = signup_state(event, span["firstStartsAt"] if span else None)
    if not state["open"]:
        reason = state["reason"]
        assert reason is not None
        if reason not in ("deadline_passed", "started") or not await claim_svc.live_invite(t, actor, event, option_id, player_id, reason):
            booked = " Nothing was booked or charged." if reason == "cancelled" else ""
            raise fail.forbidden(f"{closed_message(event, reason)}{booked}", {"reason": reason})
    options = await list_options(t, event)
    option = next((o for o in options if o["id"] == option_id), None)
    if option is None:
        raise fail.not_found("Option")
    player = await require_managed_player(t, actor, player_id)
    existing = await maybe_one(t, repo.EXISTING_REG, [option["id"], player["id"]])
    offer_live = claim_svc.offer_live(event, existing)
    claim_id = (
        existing["id"]
        if existing and existing["status"] == "invited" and (existing["bookedBy"] == actor["userId"] or player["userId"] == actor["userId"]) and offer_live
        else None
    )
    if existing and existing["status"] == "invited" and not claim_id:
        if (existing["bookedBy"] == actor["userId"] or player["userId"] == actor["userId"]) and not offer_live:
            raise fail.forbidden("This invite is no longer open.", {"reason": "invite_closed"})
        raise fail.forbidden("This invite was sent to another family member.", {"reason": "invite_not_yours"})
    if existing and not claim_id:
        pending = await maybe_one(t, repo.PENDING_PAYMENT, [existing["id"]])
        return {"registrationId": existing["id"], "paymentId": pending["id"] if pending else None, "message": "Already signed up.", "status": "existing"}
    if order is None and signup.version is not None:
        await check_signup_version(t, actor, event, options, [option_id], [player_id], signup.version)
    checked = await _check_signup(t, signup, event, span, option, player, claim_id)
    stored = StoredSignup(actor, signup, event, option, player, checked, order)
    reg_id = await _write_signup(t, stored, ip)
    payment_id = await _settle_signup(t, stored, reg_id)
    return {
        "registrationId": reg_id,
        "paymentId": payment_id,
        "message": _signup_message(player, checked, bool(checked.partner_of) and checked.status != "waitlisted"),
        "status": checked.status,
    }


async def _check_signup(
    t: Db,
    signup: NewRegistration,
    event: EventRow,
    span: EventSpan | None,
    option: EventOptionView,
    player: Player,
    claim_id: str | None,
) -> CheckedSignup:
    try:
        await assert_junior_bookable(t, player)
    except Exception:
        raise fail.forbidden(INELIGIBLE_MESSAGES["consent_missing"], {"reason": "consent_missing"}) from None
    age_date = f"{span['startDate'][:4]}-12-31" if event["kind"] == "match" and span else (span["startDate"] if span else None)
    eligibility = eligibility_for(
        limits_for(event, option),
        player,
        options={
            "age_on_date": age_date,
            "seats_left": option["seatsLeft"] + (1 if claim_id else 0),
            "is_open": True,
            "already_registered": False,
            "what": "division" if event["kind"] == "match" else "camp",
        },
    )
    if not eligibility["eligible"]:
        raise fail.forbidden(
            eligibility["message"] if eligibility["message"] is not None else "Not eligible.",
            {"reason": eligibility["reason"] if eligibility["reason"] is not None else "not_eligible", "playerId": player["id"]},
        )
    filled_up = False
    if claim_id:
        claimed = await get_registration(t, claim_id)
        filled_up = claimed is None or not await room_for_reg(t, claimed)
    waitlist = eligibility["waitlist"] or filled_up
    division = option.get("division")
    doubles = division["format"] == "doubles" if division else False
    if signup.partner and not doubles:
        raise fail.bad_request("Partners are only for doubles divisions.", {"reason": "partner_invalid"})
    partner = signup.partner
    partner_of = await entry_for_code(t, option["id"], partner.invite_code) if isinstance(partner, PartnerInviteCode) else None
    waiver = await current_waiver(t, event["id"])
    waiver_input = signup.waiver
    if waiver:
        if not waiver_input:
            raise fail.bad_request("Read and agree to the waiver to sign up.", {"reason": "waiver_required"})
        if waiver_input.waiver_id != waiver["id"]:
            raise fail.conflict("The waiver was updated while you were signing up. Please read the new version.", {"reason": "waiver_outdated"})
    price = option["currentPriceCents"]
    choice: PayChoice = (
        {"payMethod": None, "cardTiming": None}
        if waitlist and not card_only(event, price)
        else choose_pay_method("card" if waitlist else signup.method, price_cents=price, methods=event["methods"], takes_cards=event["takesCards"])
    )
    status: Literal["held", "confirmed", "waitlisted"] = "waitlisted" if waitlist else ("held" if choice["payMethod"] == "card" else "confirmed")
    payment_status: Literal["due", "none"] = "due" if choice["payMethod"] else "none"
    return CheckedSignup(
        claim_id=claim_id,
        waitlist=waitlist,
        filled_up=filled_up,
        doubles=doubles,
        partner=partner,
        partner_of=partner_of,
        waiver=waiver,
        waiver_input=waiver_input,
        price=price,
        choice=choice,
        status=status,
        payment_status=payment_status,
    )


async def _write_signup(t: Db, stored: StoredSignup, ip: str | None) -> str:
    actor, signup, event, option, player, checked, order = stored.actor, stored.signup, stored.event, stored.option, stored.player, stored.checked, stored.order
    claim_id = checked.claim_id
    status, price, choice, payment_status = checked.status, checked.price, checked.choice, checked.payment_status
    waitlist, waiver, waiver_input = checked.waitlist, checked.waiver, checked.waiver_input
    partner_of = checked.partner_of
    looking = isinstance(checked.partner, PartnerLooking)
    reg_id = claim_id or new_id("reg")
    days = await list_days(t, event["id"])
    covered = set(option["dayIds"])
    frozen_days = list(option["dayIds"] or []) or [d["id"] for d in days if d["status"] == "scheduled"] or None
    first_day_id = next((d["id"] for d in days if d["id"] in covered and d["status"] == "scheduled"), None)
    per_day = event["pricePerDayCents"] if event["pricingMode"] == "per_day" else None
    if claim_id:
        await claim_svc.claim_invite(t, stored, ip, first_day_id, per_day, frozen_days)
    else:
        await t.query(
            repo.REGISTER_INSERT,
            [
                reg_id,
                event["id"],
                option["id"],
                event["creatorProviderId"],
                player["id"],
                player["displayName"],
                actor["userId"],
                status,
                choice["payMethod"],
                price,
                payment_status,
                clock.from_ms(clock.ms(clock.business_now()) + HOLD_MS) if status == "held" else None,
                clock.now() if waitlist else None,
                signup.photo_consent,
                waiver["id"] if waiver else None,
                waiver_input.signature_name if waiver and waiver_input else None,
                actor["userId"] if waiver else None,
                clock.now() if waiver else None,
                ip if waiver else None,
                checked.doubles and looking,
                new_partner_code() if checked.doubles else None,
                partner_of if partner_of and waitlist else None,
                order.id if order else None,
                order.fee_share_cents if order else None,
                order.position if order else None,
                event["refundFullDaysBefore"],
                event["lateRefundPct"],
                first_day_id,
                per_day,
                frozen_days,
            ],
        )
    if status == "confirmed":
        await add_event_student(t, event, player["id"])
    if status == "confirmed":
        await record_registration_first_join(t, reg_id, None)
    if partner_of and status != "waitlisted":
        await pair_registrations(t, partner_of, reg_id, "link")
    elif claim_id and status == "confirmed":
        await pair_waiting_partner(t, reg_id)
    return reg_id


async def _settle_signup(t: Db, stored: StoredSignup, reg_id: str) -> str | None:
    actor, signup, event, option, player, checked, order = stored.actor, stored.signup, stored.event, stored.option, stored.player, stored.checked, stored.order
    status, price = checked.status, checked.price
    payment_id: str | None = None
    if status == "held":
        payment: NewPayment = {
            "providerId": event["creatorProviderId"],
            "payerUserId": actor["userId"],
            "purpose": "event",
            "amountCents": price,
            "registrationId": reg_id,
        }
        if order:
            payment["orderId"] = order.id
            payment["processingFeeCents"] = order.fee_share_cents
        payment_id = await create_checkout_payment(t, payment)
    elif status == "confirmed" and not order:
        await announce_confirmed(
            t,
            event,
            _confirmed_reg(reg_id, actor["userId"], player["displayName"], signup.photo_consent),
            option["label"],
        )
    elif checked.waitlist:
        await notify_hosts(
            t,
            event,
            "event.waitlisted",
            text.fill(ADMIT_COPY["waitingNotice"], name=player["displayName"], what=f"{option['label']} in {event['title']}"),
            "",
            dedupe=f"event.waitlisted:{reg_id}",
        )
    return payment_id


def _signup_message(player: Player, checked: CheckedSignup, paired: bool) -> str:
    status = checked.status
    if checked.filled_up:
        return "This group just filled up, so you’re on the waitlist. Nothing is charged unless a spot opens, and we’ll let you know the moment one does."
    if checked.waitlist:
        message = "Full right now, so you’re on the waitlist. Nothing is charged unless a spot opens, and we’ll let you know the moment one does."
        if checked.partner_of:
            message += " You’ll be paired with your partner when you get a spot, if they’re still free."
        return message
    if status == "held":
        return "Complete payment to confirm the spot."
    return f"{player['displayName']} is signed up.{' Partner confirmed.' if paired else ''}"


async def _placing_day_shares(
    t: Db, event: EventRow, event_id: str, options: list[EventOptionView], entries: list[Any], prices: list[int], shares: list[int]
) -> list[int]:
    from app.domains.events.service import spot_fees as spot_fees_svc

    per_day = event["pricePerDayCents"] if event["pricingMode"] == "per_day" else None
    by_option = {o["id"]: o for o in options}
    rows = [
        {"id": str(i), "eventId": event_id, "price": price, "perDay": per_day, "dayIds": (by_option.get(entry.option_id) or {}).get("dayIds") or None}
        for i, (entry, price) in enumerate(zip(entries, prices, strict=True))
    ]
    splits = await spot_fees_svc.split_day_fees(t, rows)
    if not splits:
        return shares
    sums: dict[str, int] = {}
    for key, _, share in splits:
        sums[key] = sums.get(key, 0) + share
    return [sums.get(str(i), share) for i, share in enumerate(shares)]


async def register_order(t: Db, actor: Actor, event_id: str, signup: NewRegistration, request_id: str, ip: str | None) -> PlacedSignupOrder:
    entries = signup.entries or []
    event = await require_event_row(t, event_id, for_update=True)
    existing = await find_order(t, actor["userId"], request_id)
    if existing:
        regs = await t.query(repo.ORDER_EXISTING_REGS, [existing["id"]])
        pending = await t.query(repo.ORDER_PENDING, [existing["id"]])
        return {"orderId": existing["id"], "registrationIds": [r["id"] for r in regs], "paymentIds": [p["id"] for p in pending]}
    options = await list_options(t, event)
    for entry in entries:
        await require_managed_player(t, actor, entry.player_id)
    if signup.version is not None or any(e.version is not None for e in entries):
        await check_order_signup_versions(t, actor, event, options, entries, signup.version)
    prices = [next((o["currentPriceCents"] for o in options if o["id"] == entry.option_id), 0) for entry in entries]
    card = signup.method == "card" and any(p > 0 for p in prices)
    shares = fee_shares(prices) if card else [0 for _ in prices]
    if card:
        shares = await _placing_day_shares(t, event, event_id, options, entries, prices, shares)
    order_id = await create_order(
        t,
        {
            "payerUserId": actor["userId"],
            "providerId": event["creatorProviderId"],
            "kind": "event",
            "requestId": request_id,
            "payMethod": signup.method,
        },
    )
    registration_ids: list[str] = []
    payment_ids: list[str] = []
    for i, entry in enumerate(entries):
        player = await require_managed_player(t, actor, entry.player_id)
        name = first_name(player["displayName"])
        try:
            placed = await register(
                t,
                actor,
                event_id,
                signup.model_copy(update={"entries": None, "option_id": entry.option_id, "player_id": entry.player_id, "partner": None, "version": None}),
                ip,
                order=SignupOrder(id=order_id, fee_share_cents=shares[i], position=i),
            )
        except AppError as error:
            raise AppError(
                error.code,
                error.message if error.message.startswith(f"{name} ") else text.fill(ORDER_COPY["notEligible"], name=name, reason=error.message),
                {**(error.details or {}), "playerId": player["id"]},
            ) from None
        if placed["status"] == "existing":
            raise fail.conflict(text.fill(ORDER_COPY["alreadyBooked"], name=name), {"reason": "already_booked", "playerId": player["id"]})
        if placed["status"] == "waitlisted":
            left = next((o["seatsLeft"] for o in await list_options(t, event) if o["id"] == entry.option_id), 0)
            short = (
                ORDER_COPY["noneLeft"]
                if left <= 0
                else (ORDER_COPY["notEnoughSpotsOne"] if left == 1 else text.fill(ORDER_COPY["notEnoughSpots"], n=str(left)))
            )
            raise fail.conflict(short, {"reason": "not_enough_spots", "spotsLeft": i + left})
        registration_ids.append(placed["registrationId"])
        if placed["paymentId"]:
            payment_ids.append(placed["paymentId"])
    regs = []
    for reg_id in registration_ids:
        regs.append(await require_registration(t, reg_id))
    if all(r["status"] == "confirmed" for r in regs):
        await tell_signed_up(t, event, regs)
    return {"orderId": order_id, "registrationIds": registration_ids, "paymentIds": payment_ids}
